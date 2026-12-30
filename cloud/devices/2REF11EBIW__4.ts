import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import { Enum } from '@/util/enum'
import AABBDevice from './aabb_device'
import {
    convertFreezerTemperature,
    convertFridgeTemperature,
    freezerRange,
    fridgeRange,
    unpackStatus,
    TemperatureUnit,
} from './fridge_common'

// ThinQ model 2REF11EBIW__4 (LRFLC2706S, counter-depth 3-door French door).
// 68-byte AABB status block (10EB initial / 10EC
// previous+current), same layout as 2REF11EIDA__4 / 2REF11EIDG__4.
//
// Verified against a live unit through the bridge:
//   byte [1] fridge setpoint raw   (44-raw in °F, 8-raw in °C) — app 36→37°F moved raw 08→07
//   byte [2] freezer setpoint raw  (6-raw in °F, -14-raw in °C) — raw 06 read 0°F in the app
//   byte [3] Ice Plus              (1=off, 2=on)
//   byte [5] Smart Grid            (0=Not In Use, 2=Seasonal, 3=Peak) — app change 02→00
//   byte [7] any door open         (0=closed, 1=open) — the only byte that moved on door events
//   byte [8] temperature unit      (0=°F, 1=°C)
//   byte [14] Sabbath mode         (0=off, 1=on)
//   byte [17] Smart Learner        (0=off, 1=on) — app toggle moved it 00→01
//   bytes [27]/[28] fridge/freezer temperature status (0=Off, 1=Well
//          maintained, 2=Very high, 3=High, 4=Low, 5=Stabilizing,
//          14=Sensor error, 15=Uncertain) — the fridge sends no numeric
//          current temperature, only this qualitative status
//   byte [30] Night view           (0=Off, 1=Every day, 2=Sunset to sunrise, 3=Custom)
//          read-only: the app writes it with a distinct F010 schedule command
//          (not F017), and HA-originated writes do not reflect in the app.
//          The F010 payload stamps the current UTC date/time (bytes 4-5 =
//          (day, hour), bytes 8-9 = ((minute - 5) mod 60, second)); a stale
//          frame only echoes [30]=2 transiently. Byte [26] is a change-
//          sequence counter
//   byte [33] ice maker status     (0=off, 1=making ice, 2=full)
//   bytes [35]/[36] fresh air / water filter life, percent (read 88% on the live unit)
//          a filter reset writes 100 to its byte, as on 2REF11EIDG__4

// Writes use the 118-byte F017 template shared by the 2REF11EIDG__4 family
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
const COMMAND_LENGTH = 118
const FRESH_AIR_FILTER = 35
const WATER_FILTER = 36
const TEMPERATURE_STATUS = Enum.of({
    Off: 0,
    'Well maintained': 1,
    'Very high': 2,
    High: 3,
    Low: 4,
    Stabilizing: 5,
    'Sensor error': 14,
    Uncertain: 15,
})

const ICE_MAKER_OPTIONS = Enum.of({
    Off: 0,
    'Making ice': 1,
    Full: 2,
})

const SMART_GRID_OPTIONS = Enum.of({
    'Not In Use': 0,
    'Seasonal Energy Saver': 2, // SMARTGRID_DD_ON in the cloud
    'Peak Energy Saver': 3, // SMARTGRID_DR_ON in the cloud
})
const NIGHT_VIEW_OPTIONS = Enum.of({
    Off: 0,
    'Every day': 1,
    'Sunset to sunrise': 2,
    Custom: 3,
})
const DOOR_OPENINGS_RECORD = 0x01
const DOOR_OPEN_TIME_RECORD = 0x11
const WATER_DISPENSED_RECORD = 0x21

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })

        // HomeAssistant configuration will be ready once we find out the temperature unit
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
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
                        ...fridgeRange(unit),
                    },
                    freezer_setpoint: {
                        platform: 'number',
                        device_class: 'temperature',
                        unique_id: '$deviceid-freezer_setpoint',
                        state_topic: '$this/freezer_setpoint',
                        command_topic: '$this/freezer_setpoint/set',
                        name: 'Freezer temperature',
                        ...freezerRange(unit),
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
                        platform: 'binary_sensor',
                        icon: 'mdi:brain',
                        unique_id: '$deviceid-smart_learner',
                        state_topic: '$this/smart_learner',
                        name: 'Smart Learner',
                    },
                    fridge_temperature_status: {
                        platform: 'sensor',
                        icon: 'mdi:thermometer',
                        unique_id: '$deviceid-fridge_temperature_status',
                        state_topic: '$this/fridge_temperature_status',
                        name: 'Fridge temperature status',
                    },
                    freezer_temperature_status: {
                        platform: 'sensor',
                        icon: 'mdi:thermometer',
                        unique_id: '$deviceid-freezer_temperature_status',
                        state_topic: '$this/freezer_temperature_status',
                        name: 'Freezer temperature status',
                    },
                    ice_maker_status: {
                        platform: 'sensor',
                        icon: 'mdi:ice-cream',
                        unique_id: '$deviceid-ice_maker_status',
                        state_topic: '$this/ice_maker_status',
                        name: 'Ice maker status',
                    },
                    smart_grid: {
                        platform: 'select',
                        icon: 'mdi:leaf',
                        unique_id: '$deviceid-smart_grid',
                        state_topic: '$this/smart_grid',
                        command_topic: '$this/smart_grid/set',
                        name: 'Smart Grid',
                        options: SMART_GRID_OPTIONS.options,
                    },
                    display_lock: {
                        platform: 'binary_sensor',
                        device_class: 'lock',
                        unique_id: '$deviceid-display_lock',
                        state_topic: '$this/display_lock',
                        name: 'Display lock',
                    },
                    night_view: {
                        platform: 'sensor',
                        icon: 'mdi:weather-night',
                        unique_id: '$deviceid-night_view',
                        state_topic: '$this/night_view',
                        name: 'Night view',
                    },
                    water_dispensed: {
                        platform: 'sensor',
                        device_class: 'water',
                        unique_id: '$deviceid-water_dispensed',
                        state_topic: '$this/water_dispensed',
                        unit_of_measurement: 'L',
                        state_class: 'total_increasing',
                        name: 'Water dispensed',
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
                    fresh_air_filter: {
                        platform: 'sensor',
                        icon: 'mdi:air-filter',
                        unique_id: '$deviceid-fresh_air_filter',
                        state_topic: '$this/fresh_air_filter',
                        unit_of_measurement: '%',
                        state_class: 'measurement',
                        name: 'Fresh air filter',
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
                    fresh_air_filter_reset: {
                        platform: 'button',
                        icon: 'mdi:restore',
                        unique_id: '$deviceid-fresh_air_filter_reset',
                        command_topic: '$this/fresh_air_filter_reset/set',
                        payload_press: '',
                        name: 'Reset fresh air filter',
                    },
                    water_filter_reset: {
                        platform: 'button',
                        icon: 'mdi:restore',
                        unique_id: '$deviceid-water_filter_reset',
                        command_topic: '$this/water_filter_reset/set',
                        payload_press: '',
                        name: 'Reset water filter',
                    },
                },
            }),
        )
    }

    start() {
        // Same initial query as 2REF11EIDA__4 / 2REF11EIDG__4.
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        // 10EB (initial status) / 10EC (previous, current)
        if (this.processCommonStatus(buf, 0x10, 68, this.processStatus)) return

        if (buf[0] === 0x10 && buf[1] === 0xc5) {
            this.processUsage(buf.subarray(2))
        }
    }

    // <seq> <count> then <count> records of <id> <recent: u16> <?> <total: u16>
    processUsage(report: Buffer) {
        const count = report[1]
        for (let i = 0; i < count; i++) {
            const record = report.subarray(2 + i * 6, 2 + i * 6 + 6)
            if (record.length < 6) return
            if (record[0] === DOOR_OPENINGS_RECORD) this.publishProperty('door_openings', record.readUInt16BE(4))
            else if (record[0] === DOOR_OPEN_TIME_RECORD) this.publishProperty('door_open_time', record.readUInt16BE(4))
            else if (record[0] === WATER_DISPENSED_RECORD)
                this.publishProperty('water_dispensed', record.readUInt16BE(4) / 1000)
        }
    }

    processStatus(curStatus: Buffer) {
        const status = unpackStatus(curStatus)
        const unit = status.tempUnit ? 'C' : 'F'
        this.setTemperatureUnit(unit)

        this.publishProperty('fridge_setpoint', convertFridgeTemperature(unit, status.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', convertFreezerTemperature(unit, status.freezerSetpoint))
        this.publishProperty('door', status.anyDoorOpen === 1 ? 'ON' : 'OFF')
        this.publishProperty('ice_plus', status.expressFreeze === 2 ? 'ON' : 'OFF')
        this.publishProperty('sabbath_mode', status.sabbathMode === 1 ? 'ON' : 'OFF')
        this.publishProperty('smart_learner', status.smartCare === 1 ? 'ON' : 'OFF')
        this.publishProperty('fridge_temperature_status', TEMPERATURE_STATUS.map(curStatus[27]))
        this.publishProperty('freezer_temperature_status', TEMPERATURE_STATUS.map(curStatus[28]))
        this.publishProperty('ice_maker_status', ICE_MAKER_OPTIONS.map(curStatus[33]))
        this.publishProperty('smart_grid', SMART_GRID_OPTIONS.map(status.smartSaving))
        this.publishProperty('night_view', NIGHT_VIEW_OPTIONS.map(curStatus[30]))
        this.publishProperty('display_lock', status.displayLock === 2 ? 'ON' : 'OFF')
        this.publishProperty('fresh_air_filter', curStatus[FRESH_AIR_FILTER])
        this.publishProperty('water_filter', curStatus[WATER_FILTER])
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

        if (prop === 'fridge_setpoint') {
            this.command({ 1: convertFridgeTemperature(unit, Number(mqttValue)), 8: unitByte })
        } else if (prop === 'freezer_setpoint') {
            this.command({ 2: convertFreezerTemperature(unit, Number(mqttValue)), 8: unitByte })
        } else if (prop === 'ice_plus') {
            this.command({ 3: mqttValue === 'ON' ? 2 : 1 })
        } else if (prop === 'sabbath_mode') {
            this.command({ 14: mqttValue === 'ON' ? 1 : 0 })
        } else if (prop === 'fresh_air_filter_reset') {
            this.command({ [FRESH_AIR_FILTER]: 100 })
        } else if (prop === 'water_filter_reset') {
            this.command({ [WATER_FILTER]: 100 })
        } else if (prop === 'smart_grid') {
            const code = SMART_GRID_OPTIONS.unmap(mqttValue)
            if (code === undefined) console.warn(`Unexpected value ${mqttValue}`)
            else this.command({ 5: code })
        } else {
            console.warn(`Unknown property ${prop}`)
        }
    }
}
