import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import { Enum } from '@/util/enum'
import AABBDevice from './aabb_device'
import { unpackStatus, type TemperatureUnit } from './fridge_common'

// LG LF21G6200S /00 (21 cu. ft. 3-Door Counter-Depth French Door Refrigerator, no dispenser).
// ThinQ2 model 2REF11EBIR__4 (protocolVer 4.9 / appInfo.protocolVer 7).
//
// Sends 65-byte status blocks in 10EB (initial) / 10EC (previous + current) after the standard
// F0ED1211010000010400 startup query, alongside 0x0A long-frame telemetry envelopes (acked by
// AABBDevice with autoAck=true), 10C5 15-minute door-usage reports, and 103E energy statistics
// (10 3E [Delta Wh: u16BE] [Accum Wh: u16BE] [Seq]).
//
// F017 commands use the same layout and COMMAND_FIXED bytes as 2REF11EIDG__4, padded to 120 bytes.
//
// Confirmed status / command offsets (0-indexed):
//   [1]  fridgeSetpoint     see FRIDGE_F / FRIDGE_C maps
//   [2]  freezerSetpoint    see FREEZER_F / FREEZER_C maps
//   [3]  expressFreeze      Ice Plus: 1=OFF, 2=ON
//   [5]  smartSaving        Smart Grid: 0=Not In Use, 2=Seasonal Energy Saver, 3=Peak Energy Saver
//   [7]  anyDoorOpen        0=closed, 1=open
//   [8]  tempUnit           0=°F, 1=°C
//   [14] sabbathMode        0=OFF, 1=ON
//   [17] smartCare          Smart Learner: 0=OFF, 1=ON
//   [33] iceMaker2Status    Freezer ice maker (read-only): 0=Off, 1=Ice Making, 2=Full
//   [36] waterFilter        Water filter life remaining, percent (0..100); writing 100 resets it
//   [40] buzzerSoundOnOff   Button Sound: 0=OFF, 1=ON
//   [42] doorAlarmSound     Notification Sound: 0=Default, 1=Melody 1, 2=Melody 2, 3=Melody 3, 4=Melody 4

const COMMAND_FIXED: Record<number, number> = {
    21: 0x00,
    22: 0x00,
    23: 0x00,
    26: 0x00,
    31: 0x00,
    41: 0x00,
    45: 0x1e,
    70: 0x0a,
    102: 0x00,
}
const COMMAND_LENGTH = 120
const STATUS_LENGTH = 65

const ICE_MAKER_STATUS = 33
const WATER_FILTER = 36
const BUTTON_SOUND = 40
const NOTIFICATION_SOUND = 42

const DOOR_OPENINGS_RECORD = 0x01
const DOOR_OPEN_TIME_RECORD = 0x11

const ICE_MAKER_STATES = Enum.of({
    Off: 0,
    'Ice Making': 1,
    Full: 2,
})

const SMART_GRID_OPTIONS = Enum.of({
    'Not In Use': 0,
    'Seasonal Energy Saver': 2,
    'Peak Energy Saver': 3,
})

const NOTIFICATION_SOUNDS = Enum.of({
    Default: 0,
    'Melody 1': 1,
    'Melody 2': 2,
    'Melody 3': 3,
    'Melody 4': 4,
})

const FRIDGE_F = new Map([
    [1, 43],
    [2, 42],
    [3, 41],
    [4, 40],
    [5, 39],
    [6, 38],
    [7, 37],
    [8, 36],
    [9, 35],
    [10, 34],
    [11, 33],
])

const FREEZER_F = new Map([
    [1, 5],
    [2, 4],
    [3, 3],
    [4, 2],
    [5, 1],
    [6, 0],
    [7, -1],
    [8, -2],
    [9, -3],
    [10, -4],
    [11, -5],
    [12, -6],
    [13, -7],
])

const FRIDGE_C = new Map([
    [1, 7],
    [2, 6],
    [3, 5],
    [5, 4],
    [7, 3],
    [9, 2],
    [11, 1],
])

const FREEZER_C = new Map([
    [1, -15],
    [3, -16],
    [5, -17],
    [7, -18],
    [9, -19],
    [10, -20],
    [11, -21],
    [12, -22],
    [13, -23],
])

function inverseLookup(table: Map<number, number>, value: number): number | undefined {
    for (const [raw, v] of table) if (v === value) return raw
    return undefined
}

function range(table: Map<number, number>, unit: TemperatureUnit) {
    const values = [...table.values()]
    return {
        unit_of_measurement: unit === 'F' ? '°F' : '°C',
        min: Math.min(...values),
        max: Math.max(...values),
    }
}

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
    }

    private tables(unit: TemperatureUnit) {
        return unit === 'F' ? { fridge: FRIDGE_F, freezer: FREEZER_F } : { fridge: FRIDGE_C, freezer: FREEZER_C }
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
        const { fridge, freezer } = this.tables(unit)
        this.setConfig(
            allowExtendedType({
                ...this.deviceConfig,
                components: {
                    fridge_setpoint: {
                        platform: 'number',
                        device_class: 'temperature',
                        unique_id: '$deviceid-fridge_setpoint',
                        state_topic: '$this/fridge_setpoint',
                        command_topic: '$this/fridge_setpoint/set',
                        name: 'Fridge temperature',
                        ...range(fridge, unit),
                    },
                    freezer_setpoint: {
                        platform: 'number',
                        device_class: 'temperature',
                        unique_id: '$deviceid-freezer_setpoint',
                        state_topic: '$this/freezer_setpoint',
                        command_topic: '$this/freezer_setpoint/set',
                        name: 'Freezer temperature',
                        ...range(freezer, unit),
                    },
                    door: {
                        platform: 'binary_sensor',
                        device_class: 'door',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                    },
                    ice_plus: {
                        platform: 'switch',
                        icon: 'mdi:snowflake',
                        unique_id: '$deviceid-ice_plus',
                        state_topic: '$this/ice_plus',
                        command_topic: '$this/ice_plus/set',
                        name: 'Ice Plus',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    ice_maker: {
                        platform: 'sensor',
                        device_class: 'enum',
                        icon: 'mdi:cube-outline',
                        unique_id: '$deviceid-ice_maker',
                        state_topic: '$this/ice_maker',
                        name: 'Ice Maker',
                        options: ICE_MAKER_STATES.options,
                    },
                    sabbath_mode: {
                        platform: 'switch',
                        icon: 'mdi:candle',
                        unique_id: '$deviceid-sabbath_mode',
                        state_topic: '$this/sabbath_mode',
                        command_topic: '$this/sabbath_mode/set',
                        name: 'Sabbath Mode',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    smart_learner: {
                        platform: 'switch',
                        icon: 'mdi:brain',
                        unique_id: '$deviceid-smart_learner',
                        state_topic: '$this/smart_learner',
                        command_topic: '$this/smart_learner/set',
                        name: 'Smart Learner',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    smart_grid: {
                        platform: 'select',
                        icon: 'mdi:transmission-tower',
                        unique_id: '$deviceid-smart_grid',
                        state_topic: '$this/smart_grid',
                        command_topic: '$this/smart_grid/set',
                        name: 'Smart Grid',
                        options: SMART_GRID_OPTIONS.options,
                    },
                    water_filter: {
                        platform: 'sensor',
                        icon: 'mdi:water-check',
                        unique_id: '$deviceid-water_filter',
                        state_topic: '$this/water_filter',
                        unit_of_measurement: '%',
                        state_class: 'measurement',
                        name: 'Water filter',
                    },
                    water_filter_reset: {
                        platform: 'button',
                        icon: 'mdi:restore',
                        unique_id: '$deviceid-water_filter_reset',
                        command_topic: '$this/water_filter_reset/set',
                        payload_press: '',
                        name: 'Reset water filter',
                    },
                    button_sound: {
                        platform: 'switch',
                        icon: 'mdi:volume-high',
                        unique_id: '$deviceid-button_sound',
                        state_topic: '$this/button_sound',
                        command_topic: '$this/button_sound/set',
                        name: 'Button sound',
                        payload_on: 'ON',
                        payload_off: 'OFF',
                    },
                    notification_sound: {
                        platform: 'select',
                        icon: 'mdi:music-note',
                        unique_id: '$deviceid-notification_sound',
                        state_topic: '$this/notification_sound',
                        command_topic: '$this/notification_sound/set',
                        name: 'Notification sound',
                        options: NOTIFICATION_SOUNDS.options,
                    },
                    door_openings: {
                        platform: 'sensor',
                        icon: 'mdi:door-open',
                        unique_id: '$deviceid-door_openings',
                        state_topic: '$this/door_openings',
                        state_class: 'total_increasing',
                        name: 'Door openings',
                    },
                    door_open_time: {
                        platform: 'sensor',
                        device_class: 'duration',
                        unique_id: '$deviceid-door_open_time',
                        state_topic: '$this/door_open_time',
                        unit_of_measurement: 's',
                        state_class: 'total_increasing',
                        name: 'Door open time',
                    },
                    energy: {
                        platform: 'sensor',
                        device_class: 'energy',
                        state_class: 'total_increasing',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        unit_of_measurement: 'Wh',
                        icon: 'mdi:lightning-bolt',
                        name: 'Energy',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        if (this.processCommonStatus(buf, 0x10, STATUS_LENGTH, this.processStatus)) return

        if (buf.length >= 4 && buf[0] === 0x10 && buf[1] === 0xc5) {
            this.processUsage(buf.subarray(2))
        } else if (buf.length === 7 && buf[0] === 0x10 && buf[1] === 0x3e) {
            this.publishProperty('energy', buf.readUInt16BE(4))
        }
    }

    processStatus(curStatus: Buffer) {
        const status = unpackStatus(curStatus)
        const unit: TemperatureUnit = status.tempUnit ? 'C' : 'F'
        this.setTemperatureUnit(unit)

        const { fridge, freezer } = this.tables(unit)
        const fridgeTemp = fridge.get(status.fridgeSetpoint)
        const freezerTemp = freezer.get(status.freezerSetpoint)
        if (fridgeTemp !== undefined) this.publishProperty('fridge_setpoint', fridgeTemp)
        if (freezerTemp !== undefined) this.publishProperty('freezer_setpoint', freezerTemp)

        this.publishProperty('door', status.anyDoorOpen === 1 ? 'ON' : 'OFF')
        this.publishProperty('ice_plus', status.expressFreeze === 2 ? 'ON' : 'OFF')
        this.publishProperty('ice_maker', ICE_MAKER_STATES.map(curStatus[ICE_MAKER_STATUS]))
        this.publishProperty('sabbath_mode', status.sabbathMode === 1 ? 'ON' : 'OFF')
        this.publishProperty('smart_learner', status.smartCare === 1 ? 'ON' : 'OFF')
        this.publishProperty('smart_grid', SMART_GRID_OPTIONS.map(status.smartSaving))
        this.publishProperty('water_filter', curStatus[WATER_FILTER])
        this.publishProperty('button_sound', curStatus[BUTTON_SOUND] === 1 ? 'ON' : 'OFF')
        this.publishProperty('notification_sound', NOTIFICATION_SOUNDS.map(curStatus[NOTIFICATION_SOUND]))
    }

    // <seq> <count> then <count> records of <id> <recent: u16> <?> <total: u16>
    processUsage(report: Buffer) {
        const count = report[1]
        for (let i = 0; i < count; i++) {
            const record = report.subarray(2 + i * 6, 2 + i * 6 + 6)
            if (record.length < 6) return
            if (record[0] === DOOR_OPENINGS_RECORD) {
                this.publishProperty('door_openings', record.readUInt16BE(4))
            } else if (record[0] === DOOR_OPEN_TIME_RECORD) {
                this.publishProperty('door_open_time', record.readUInt16BE(4))
            }
        }
    }

    command(fields: Record<number, number>) {
        const message = Buffer.alloc(2 + COMMAND_LENGTH, 0xff)
        message[0] = 0xf0
        message[1] = 0x17
        for (const [index, value] of Object.entries({ ...COMMAND_FIXED, ...fields })) message[2 + Number(index)] = value
        this.send(message)
    }

    setProperty(prop: string, mqttValue: string) {
        const unit = this.temperatureUnit || 'F'
        const unitByte = unit === 'C' ? 1 : 0
        const { fridge, freezer } = this.tables(unit)

        if (prop === 'fridge_setpoint') {
            const raw = inverseLookup(fridge, Number(mqttValue))
            if (raw !== undefined) this.command({ 1: raw, 8: unitByte })
        } else if (prop === 'freezer_setpoint') {
            const raw = inverseLookup(freezer, Number(mqttValue))
            if (raw !== undefined) this.command({ 2: raw, 8: unitByte })
        } else if (prop === 'ice_plus') {
            this.command({ 3: mqttValue === 'ON' ? 2 : 1 })
        } else if (prop === 'smart_grid') {
            const code = SMART_GRID_OPTIONS.unmap(mqttValue)
            if (code !== undefined) this.command({ 5: code })
        } else if (prop === 'sabbath_mode') {
            this.command({ 14: mqttValue === 'ON' ? 1 : 0 })
        } else if (prop === 'smart_learner') {
            this.command({ 17: mqttValue === 'ON' ? 1 : 0 })
        } else if (prop === 'water_filter_reset') {
            this.command({ [WATER_FILTER]: 100 })
        } else if (prop === 'button_sound') {
            this.command({ [BUTTON_SOUND]: mqttValue === 'ON' ? 1 : 0 })
        } else if (prop === 'notification_sound') {
            const code = NOTIFICATION_SOUNDS.unmap(mqttValue)
            if (code !== undefined) this.command({ [NOTIFICATION_SOUND]: code })
        } else {
            this.log(`Unknown property ${prop}`)
        }
    }
}
