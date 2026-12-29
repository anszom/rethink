import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection, type DeviceDiscovery } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'

// LG LRGL5825F gas range, reporting modelName "WLRGL5825F" (deviceType 301).
//
// Same AABB framing and 62-byte status record as the electric range WLREL6323S
// (class byte 0x40), with the same offsets for state, mode, door and cooktop.
// Differences: a current-temperature byte (offset 8), and a gas-specific mode table.
//
// Confirmed live on a real unit while cooking:
//   [0] oven state       (1=Preheat, 2=Cooking)
//   [1] cook mode        (1=Bake, 8=Warm)
//   [5,6] target temp    (big endian; the top bit is the unit: 80 AF = 175C, 01 5E = 350F)
//   [7,8] current temp   (same unit as the target)
//   [11] door (bit 0x08)
//   [12,13,14] kitchen timer, remaining seconds/minutes/hours
//   [36,38] cooktop burners (0x01 = on)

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

// Gas-range mode table (from the modelJson UpperCookMode enum, index-ordered).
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
    'Speed Roast': 0x10,
    'Air Fry': 0x11,
})

// The range only reports its temperature unprompted when preheating ends, so ask for it while the oven is on.
const ACTIVE_STATES = new Set([0x01, 0x02])
const ACTIVE_QUERY_INTERVAL = 30 * 1000

// Later reports of a running timer can disagree with the first by a second or so; don't move the finish time for that.
const TIMER_TOLERANCE = 5 * 1000

// Preference write: one command carries the app's whole Preference screen, with 0x80 marking what to leave alone.
// Same layout as WFV474PGV, except that this range's app always sends 0 for the temperature adjustment (byte 5)
// while leaving its unit (byte 4) untouched. None of these settings are reported back.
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

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Gas Range' })
        // An idle oven doesn't report its unit
        this.setTemperatureUnit('°F')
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
        if (this.processCommonStatus(buf, CLASS_BYTE, STATUS_RECORD_LENGTH, this.publishStatus)) return

        this.log('undecoded frame', buf.toString('hex'))
    }

    publishStatus(current: Buffer) {
        this.publishProperty('oven_status', this.formatEnum(OVEN_STATES, current[OVEN_STATE_OFFSET]))
        this.publishProperty('oven_mode', this.formatEnum(OVEN_MODES, current[OVEN_MODE_OFFSET]))

        const target = current.readUInt16BE(OVEN_SET_TEMPERATURE_OFFSET)
        if (target !== 0) this.setTemperatureUnit(target & TEMPERATURE_CELSIUS_FLAG ? '°C' : '°F')
        this.publishProperty('oven_set_temperature', this.formatTemperature(target))
        this.publishProperty(
            'oven_current_temperature',
            this.formatTemperature(current.readUInt16BE(OVEN_CURRENT_TEMPERATURE_OFFSET)),
        )

        const doorOpen = (current[OVEN_DOOR_FLAGS_OFFSET] & OVEN_DOOR_OPEN_MASK) !== 0
        this.publishProperty('oven_door', doorOpen ? 'ON' : 'OFF')

        const cooktopOn = COOKTOP_STATE_OFFSETS.some((offset) => current[offset] !== 0)
        this.publishProperty('cooktop_status', cooktopOn ? 'ON' : 'OFF')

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
        }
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
