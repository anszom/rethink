import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection, type DeviceDiscovery } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'

// LG LRGL5823S gas range, reporting modelName "WLRGL5823S" (deviceType 301, RTK_RTL8711am,
// clip_hna_v2.9.244). Sibling of the LRGL5825F: same AABB framing and 62-byte status record as the
// electric range WLREL6323S (class byte 0x40), with the same offsets for state, mode, door and
// cooktop.
//
// Confirmed live on a real unit:
//   [0] oven state       (0=Initial, 1=Preheat, 2=Cooking; the 5823 reports no other states yet)
//   [1] cook mode        (0x80 flag on remotely started cooks; masked before the lookup)
//   [2,3,4] cook time    remaining seconds/minutes/hours (set by a timed bake / remote start)
//   [5,6] target temp    (big endian; the top bit is the unit: 80 AF = 175C, 01 5E = 350F)
//   [7,8] current temp   (same unit as the target; the display's preheat figure, 0 while it shows
//                        the cook time countdown)
//   [11] door (bit 0x08)
//   [12,13,14] kitchen timer, remaining seconds/minutes/hours
//   [15] flags — 0x0E idle, 0x01 Remote Start armed, 0x23/0x21 while cooking
//   [36..39] cooktop burners (nonzero = on; the knobs are valves, so the burner isn't identified)

const CLASS_BYTE = 0x40
const STATUS_RECORD_LENGTH = 62

const OVEN_STATE_OFFSET = 0
const OVEN_MODE_OFFSET = 1
const OVEN_SET_TEMPERATURE_OFFSET = 5
const OVEN_CURRENT_TEMPERATURE_OFFSET = 7
const TEMPERATURE_CELSIUS_FLAG = 0x8000
const TEMPERATURE_MASK = 0x7fff
const OVEN_DOOR_FLAGS_OFFSET = 11
const OVEN_DOOR_OPEN_MASK = 0x08
const TIMER_OFFSET = 12
const COOK_TIME_SECONDS_OFFSET = 2
const COOK_TIME_MINUTES_OFFSET = 3
const COOK_TIME_HOURS_OFFSET = 4
const COOKTOP_STATE_OFFSETS = [36, 37, 38, 39]

const OVEN_STATES = Enum.of({
    Initial: 0x00,
    Preheating: 0x01,
    Cooking: 0x02,
    Done: 0x03,
    Cooling: 0x04,
    Cleaning: 0x05,
    'Cleaning Done': 0x06,
})

// Gas-range mode table, from the LRGL5825F's modelJson UpperCookMode enum. Confirmed on this
// model's panel: Bake 0x01, Convection Bake 0x03, Broil 0x07, Warm 0x08, and 0x10 for the Air
// Fry function of the Air Fry/Warm key (labelled Air Fry for this model; the 5825 calls it Speed
// Roast). The rest of the table carries over from the 5825 and has not been exercised here.
const OVEN_MODES = Enum.of({
    None: 0x00,
    Bake: 0x01,
    Roast: 0x02,
    'Convection Bake': 0x03,
    'Convection Roast': 0x04,
    'Crisp Convection': 0x05,
    Favorite: 0x06,
    Broil: 0x07,
    Warm: 0x08,
    Proof: 0x09,
    Pizza: 0x0a,
    'Slow Cook': 0x0b,
    Probe: 0x0c,
    'Easy Clean': 0x0d,
    'Speed Broil': 0x0e,
    'Self Clean': 0x0f,
    'Air Fry': 0x10,
})

// The range doesn't push the display's temperature during preheat, so ask for the status while it is on.
const ACTIVE_STATES = new Set([0x01, 0x02])
const ACTIVE_QUERY_INTERVAL = 30 * 1000

// Later reports of a running timer can disagree with the first by a second or so; don't move the finish time for that.
const TIMER_TOLERANCE = 5 * 1000

// Remote start. Command shape taken from the WFV474PGV double-oven driver (captured from the LG
// app): F0 43 20 0B, operation, four zero bytes, 16-bit setpoint, hours, minutes, then 00 00.
// Operation 0x01 is Bake there; a remotely started cook reports its mode with bit 0x80 set.
// The oven enforces the arming interlock itself: a start to an unarmed oven is answered with a
// rejection acknowledgement and nothing happens.
const REMOTE_START_OPERATION_BAKE = 0x01
const REMOTE_MODE_FLAG = 0x80
const MIN_REMOTE_TEMPERATURE = 170
const MAX_REMOTE_TEMPERATURE = 550
const REMOTE_TEMPERATURE_STEP = 5
const MAX_REMOTE_COOK_TIME_MINUTES = 24 * 60
const CANCEL_COMMAND = [0xf0, 0x44, 0x00]
// Offset 15 carries a flags byte. Observed: idle 0x0E, Remote Start armed 0x01, cooking 0x23/0x21.
// Treat 0x01 as "Remote Start armed", as the double-oven driver does for its cavity flag.
const REMOTE_START_FLAGS_OFFSET = 15
const REMOTE_START_ARMED = 0x01

// Preference write: one command carries the app's whole Preference screen, with 0x80 marking what
// to leave alone. Same layout as the WLRGL5825F and WFV474PGV drivers. The clock fields are
// confirmed working on this unit (display updates after the write; timezone comes from the
// container's TZ); the other rows are ACKed but were not independently observed changing.
// None of these settings are reported back.
const PREFERENCE_COMMAND = [0xf0, 0x43, 0x21, 0x0e]
const PREFERENCE_NO_CHANGE = [0x80, 0x80, 0x80, 0x80, 0x80, 0x00, 0x80, 0x80, 0x80, 0x80, 0x80, 0xff, 0x80]
const CLOCK_HOURS = 0
const CLOCK_MINUTES = 1
const CLOCK_12_HOUR = 2
const AUTO_CONVERSION = 3
const PREHEAT_ALARM_LIGHT = 7
const BEEPER_VOLUME = 8
const ON_OFF = Enum.of({ ON: 1, OFF: 0 })
const BEEPER_VOLUMES = Enum.of({ High: 2, Low: 1, Mute: 0 })

type TemperatureUnit = '°F' | '°C'

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined
    timerFinish: number | undefined
    queryTimer: ReturnType<typeof setInterval> | undefined
    remote = { temperature: 350, cookTime: 0 }

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Gas Range' })
        // An idle oven doesn't report its unit
        this.setTemperatureUnit('°F')
        this.publishProperty('remote_temperature', this.remote.temperature)
        this.publishProperty('remote_cook_time', this.remote.cookTime)
        this.publishProperty('remote_start', 'OFF')
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
        this.setConfig(
            allowExtendedType({
                ...this.deviceConfig,
                components: {
                    cooktop_status: {
                        platform: 'binary_sensor',
                        icon: 'mdi:stove',
                        unique_id: '$deviceid-cooktop_status',
                        state_topic: '$this/cooktop_status',
                        name: 'Cooktop',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    oven_status: {
                        platform: 'sensor',
                        device_class: 'enum',
                        icon: 'mdi:stove',
                        unique_id: '$deviceid-oven_status',
                        state_topic: '$this/oven_status',
                        name: 'Oven Status',
                        options: OVEN_STATES.options,
                    },
                    oven_mode: {
                        platform: 'sensor',
                        device_class: 'enum',
                        icon: 'mdi:chef-hat',
                        unique_id: '$deviceid-oven_mode',
                        state_topic: '$this/oven_mode',
                        name: 'Oven Mode',
                        options: OVEN_MODES.options,
                    },
                    oven_set_temperature: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        icon: 'mdi:thermometer-chevron-up',
                        unique_id: '$deviceid-oven_set_temperature',
                        state_topic: '$this/oven_set_temperature',
                        name: 'Oven Set Temperature',
                        unit_of_measurement: unit,
                    },
                    oven_current_temperature: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        icon: 'mdi:thermometer',
                        unique_id: '$deviceid-oven_current_temperature',
                        state_topic: '$this/oven_current_temperature',
                        name: 'Oven Current Temperature',
                        unit_of_measurement: unit,
                    },
                    oven_door: {
                        platform: 'binary_sensor',
                        device_class: 'door',
                        unique_id: '$deviceid-oven_door',
                        state_topic: '$this/oven_door',
                        name: 'Oven Door',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    timer_finish: {
                        platform: 'sensor',
                        device_class: 'timestamp',
                        icon: 'mdi:timer-outline',
                        unique_id: '$deviceid-timer_finish',
                        state_topic: '$this/timer_finish',
                        name: 'Timer Finish',
                    },
                    cook_time: {
                        platform: 'sensor',
                        device_class: 'duration',
                        icon: 'mdi:av-timer',
                        unique_id: '$deviceid-cook_time',
                        state_topic: '$this/cook_time',
                        name: 'Cook Time Remaining',
                        unit_of_measurement: 's',
                    },
                    clock_sync_12h: {
                        platform: 'button',
                        entity_category: 'config',
                        icon: 'mdi:clock-check-outline',
                        unique_id: '$deviceid-clock_sync_12h',
                        command_topic: '$this/clock_sync_12h/set',
                        name: 'Sync Clock (12-hour)',
                    },
                    clock_sync_24h: {
                        platform: 'button',
                        entity_category: 'config',
                        icon: 'mdi:clock-check-outline',
                        unique_id: '$deviceid-clock_sync_24h',
                        command_topic: '$this/clock_sync_24h/set',
                        name: 'Sync Clock (24-hour)',
                    },
                    beeper_volume: {
                        platform: 'select',
                        entity_category: 'config',
                        icon: 'mdi:volume-high',
                        unique_id: '$deviceid-beeper_volume',
                        command_topic: '$this/beeper_volume/set',
                        optimistic: true,
                        name: 'Beeper Volume',
                        options: BEEPER_VOLUMES.options,
                    },
                    preheat_alarm_light: {
                        platform: 'switch',
                        entity_category: 'config',
                        icon: 'mdi:lightbulb-on-outline',
                        unique_id: '$deviceid-preheat_alarm_light',
                        command_topic: '$this/preheat_alarm_light/set',
                        optimistic: true,
                        name: 'Preheating Alarm Light',
                    },
                    auto_conversion: {
                        platform: 'switch',
                        entity_category: 'config',
                        icon: 'mdi:thermometer-auto',
                        unique_id: '$deviceid-auto_conversion',
                        command_topic: '$this/auto_conversion/set',
                        optimistic: true,
                        name: 'Auto Conversion',
                    },
                    remote_temperature: {
                        platform: 'number',
                        device_class: 'temperature',
                        icon: 'mdi:thermometer-chevron-up',
                        unique_id: '$deviceid-remote_temperature',
                        state_topic: '$this/remote_temperature',
                        command_topic: '$this/remote_temperature/set',
                        unit_of_measurement: '°F',
                        min: MIN_REMOTE_TEMPERATURE,
                        max: MAX_REMOTE_TEMPERATURE,
                        step: REMOTE_TEMPERATURE_STEP,
                        mode: 'box',
                        name: 'Remote Temperature',
                    },
                    remote_cook_time: {
                        platform: 'number',
                        device_class: 'duration',
                        icon: 'mdi:timer-outline',
                        unique_id: '$deviceid-remote_cook_time',
                        state_topic: '$this/remote_cook_time',
                        command_topic: '$this/remote_cook_time/set',
                        unit_of_measurement: 'min',
                        min: 0,
                        max: MAX_REMOTE_COOK_TIME_MINUTES,
                        step: 1,
                        mode: 'box',
                        name: 'Remote Cook Time',
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        icon: 'mdi:remote',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote Start Ready',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    start: {
                        platform: 'button',
                        icon: 'mdi:play-circle-outline',
                        unique_id: '$deviceid-start',
                        command_topic: '$this/start/set',
                        payload_press: 'PRESS',
                        name: 'Start Bake',
                        availability: [
                            { topic: '$this/availability' },
                            { topic: '$rethink/availability' },
                            { topic: '$this/remote_start', payload_available: 'ON', payload_not_available: 'OFF' },
                        ],
                        availability_mode: 'all',
                    },
                    cancel: {
                        platform: 'button',
                        icon: 'mdi:stop-circle-outline',
                        unique_id: '$deviceid-cancel',
                        command_topic: '$this/cancel/set',
                        payload_press: 'PRESS',
                        name: 'Cancel Oven',
                    },
                },
            }),
        )
    }

    start() {
        this.query()
    }

    drop() {
        this.setPolling(false)
        super.drop()
    }

    setPolling(active: boolean) {
        if (active === (this.queryTimer !== undefined)) return

        if (active) {
            this.queryTimer = setInterval(() => this.query(), ACTIVE_QUERY_INTERVAL)
        } else {
            clearInterval(this.queryTimer)
            this.queryTimer = undefined
        }
    }

    query() {
        // Reuse the electric range's status query (best effort); the gas range may
        // answer with the same EB status frame.
        this.send(Buffer.from('f0ed114101000000181a0207080c14191a1e262b30353a00000000000000000000000000', 'hex'))
    }

    processAABB(buf: Buffer) {
        // Generic acknowledgements echo the command family in byte 2 and a result in byte 3.
        // Families: 0x43 set/start/preference, 0x44 oven cancel. Result 0x00 is success.
        if (buf.length === 4 && buf[0] === CLASS_BYTE && buf[1] === 0x00 && (buf[2] === 0x43 || buf[2] === 0x44)) {
            if (buf[3] !== 0x00) this.log('command rejected by the oven', buf.toString('hex'))
            return
        }
        if (this.processCommonStatus(buf, CLASS_BYTE, STATUS_RECORD_LENGTH, this.publishStatus)) return

        this.log('undecoded frame', buf.toString('hex'))
    }

    publishStatus(current: Buffer) {
        this.publishProperty('oven_status', this.formatEnum(OVEN_STATES, current[OVEN_STATE_OFFSET]))
        this.publishProperty('oven_mode', this.formatEnum(OVEN_MODES, current[OVEN_MODE_OFFSET] & ~REMOTE_MODE_FLAG))

        const target = current.readUInt16BE(OVEN_SET_TEMPERATURE_OFFSET)
        if (target !== 0) this.setTemperatureUnit(target & TEMPERATURE_CELSIUS_FLAG ? '°C' : '°F')
        this.publishProperty('oven_set_temperature', this.formatTemperature(target))
        this.publishProperty(
            'oven_current_temperature',
            this.formatTemperature(current.readUInt16BE(OVEN_CURRENT_TEMPERATURE_OFFSET)),
        )

        const doorOpen = (current[OVEN_DOOR_FLAGS_OFFSET] & OVEN_DOOR_OPEN_MASK) !== 0
        this.publishProperty('oven_door', doorOpen ? 'ON' : 'OFF')

        const armed = current[REMOTE_START_FLAGS_OFFSET] === REMOTE_START_ARMED
        this.publishProperty('remote_start', armed ? 'ON' : 'OFF')

        const cooktopOn = COOKTOP_STATE_OFFSETS.some((offset) => current[offset] !== 0)
        this.publishProperty('cooktop_status', cooktopOn ? 'ON' : 'OFF')

        const cookSeconds =
            current[COOK_TIME_HOURS_OFFSET] * 3600 +
            current[COOK_TIME_MINUTES_OFFSET] * 60 +
            current[COOK_TIME_SECONDS_OFFSET]
        this.publishProperty('cook_time', cookSeconds > 0 ? cookSeconds : undefined)

        this.publishTimer(current)
        this.setPolling(ACTIVE_STATES.has(current[OVEN_STATE_OFFSET]))
    }

    publishTimer(current: Buffer) {
        const [seconds, minutes, hours] = current.subarray(TIMER_OFFSET, TIMER_OFFSET + 3)
        const remaining = ((hours * 60 + minutes) * 60 + seconds) * 1000

        if (remaining === 0) {
            this.timerFinish = undefined
        } else {
            const finish = Date.now() + remaining
            if (this.timerFinish === undefined || Math.abs(finish - this.timerFinish) > TIMER_TOLERANCE)
                this.timerFinish = finish
        }
        this.publishProperty('timer_finish', this.timerFinish && new Date(this.timerFinish).toISOString())
    }

    // Zero is the range declining to report rather than a reading.
    formatTemperature(raw: number) {
        return raw & TEMPERATURE_MASK || undefined
    }

    setProperty(prop: string, mqttValue: string) {
        const now = new Date()
        switch (prop) {
            case 'clock_sync_12h':
                return this.sendClock(now.getHours(), now.getMinutes(), true)
            case 'clock_sync_24h':
                return this.sendClock(now.getHours(), now.getMinutes(), false)
            case 'beeper_volume':
                return this.sendPreference(BEEPER_VOLUME, BEEPER_VOLUMES.unmap(mqttValue))
            case 'preheat_alarm_light':
                return this.sendPreference(PREHEAT_ALARM_LIGHT, ON_OFF.unmap(mqttValue))
            case 'auto_conversion':
                return this.sendPreference(AUTO_CONVERSION, ON_OFF.unmap(mqttValue))
            case 'remote_temperature':
                this.remote.temperature = this.stageNumber(prop, mqttValue, this.remote.temperature)
                return
            case 'remote_cook_time':
                this.remote.cookTime = this.stageNumber(prop, mqttValue, this.remote.cookTime)
                return
            case 'start':
                return this.sendRemoteStart(REMOTE_START_OPERATION_BAKE, this.remote.temperature, this.remote.cookTime)
            case 'cancel':
                return this.send(Buffer.from(CANCEL_COMMAND))
        }
    }

    // Zero cook time means no time limit, as on the double oven.
    stageNumber(prop: string, mqttValue: string, previous: number) {
        if (!/^\d+$/.test(mqttValue.trim())) return previous

        const value = Number(mqttValue.trim())
        this.publishProperty(prop, value)
        return value
    }

    sendRemoteStart(operation: number, temperature: number, cookTimeMinutes: number) {
        const hours = Math.floor(cookTimeMinutes / 60)
        const minutes = cookTimeMinutes % 60
        // Command fields are hours, minutes, seconds (unlike the status record's s/m/h order).
        this.send(
            Buffer.from([
                0xf0,
                0x43,
                0x20,
                0x0b,
                operation,
                0x00,
                0x00,
                0x00,
                0x00,
                temperature >> 8,
                temperature & 0xff,
                hours,
                minutes,
                0x00,
                0x00,
            ]),
        )
    }

    sendClock(hours: number, minutes: number, twelveHour: boolean) {
        const payload = [...PREFERENCE_NO_CHANGE]
        payload[CLOCK_HOURS] = twelveHour ? hours % 12 || 12 : hours
        payload[CLOCK_MINUTES] = minutes
        payload[CLOCK_12_HOUR] = twelveHour ? 1 : 0
        this.send(Buffer.from([...PREFERENCE_COMMAND, ...payload]))
    }

    sendPreference(index: number, value: number | undefined) {
        if (value === undefined) return

        const payload = [...PREFERENCE_NO_CHANGE]
        payload[index] = value
        this.send(Buffer.from([...PREFERENCE_COMMAND, ...payload]))
    }

    formatEnum(table: ReturnType<typeof Enum.of>, value: number) {
        const mapped = table.map(value)
        if (mapped === undefined) this.log('undecoded value', value.toString(16))
        return mapped
    }
}
