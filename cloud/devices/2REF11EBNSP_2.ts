import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type ComponentInfo, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import { Enum } from '@/util/enum'
import AABBDevice from './aabb_device'
import { packStatus, type Status, type TemperatureUnit, unpackStatus } from './fridge_common'

// 2REF11EBNSP_2 (GMQ844MC5E) - LG French door refrigerator, ThinQ2 deviceType 101 (model JSON
// "20 P-Next8 Australia 1Eva Basic PZ develop"). Uses the common fridge status layout for its
// first 18 bytes: 10EB initial / 10EC previous+current. Remaining fields are 0xFF (ignored).
//
// Confirmed status offsets (0-indexed):
//   [1]  fridge setpoint    C: 1..7 = 7..1 C, F: 1..14 = 46..33 F (model JSON tables)
//   [2]  freezer setpoint   C: 1..9 = -15..-23 C, F: 1..15 = 7..-17 F (nonlinear; 0 = Off)
//   [3]  expressMode        1=off, 2=on
//   [4]  freshAirFilter     1=Off, 2=Auto, 3=Power, 4=Replace
//   [6]  waterFilter        ignored (0xFF) on this model
//   [7]  anyDoorOpen        0=closed, 1=open
//   [8]  tempUnit           0=F, 1=C
//   [10] displayLock        1=unlocked, 2=locked
//   [17] smartCareV2        0=off, 1=on (Smart Learner)
//
// 10A8 <compartment> <0=closed 1=open> gives per-compartment door state: 1=fridge, 2=freezer.
// 10AF, 1018, 1077 and 1031 are left undecoded.
//
// F017 writes use the common 41-byte status layout, all 0xFF ("leave unchanged") except the
// fields being set.

const STATUS_LENGTH = 18
const COMMAND_LENGTH = 41

const EXPRESS_ON = 2
const EXPRESS_OFF = 1
const FRESH_AIR_REPLACE = 4
const DISPLAY_LOCKED = 2

const FRESH_AIR_MODES = Enum.of({ Off: 1, Auto: 2, Power: 3 })

const DOOR_COMPARTMENTS: Record<number, string> = { 1: 'fridge_door', 2: 'freezer_door' }

const FRIDGE_C = new Map([
    [1, 7],
    [2, 6],
    [3, 5],
    [4, 4],
    [5, 3],
    [6, 2],
    [7, 1],
])
const FREEZER_C = new Map([
    [1, -15],
    [2, -16],
    [3, -17],
    [4, -18],
    [5, -19],
    [6, -20],
    [7, -21],
    [8, -22],
    [9, -23],
])
const FRIDGE_F = new Map([
    [1, 46],
    [2, 45],
    [3, 44],
    [4, 43],
    [5, 42],
    [6, 41],
    [7, 40],
    [8, 39],
    [9, 38],
    [10, 37],
    [11, 36],
    [12, 35],
    [13, 34],
    [14, 33],
])
const FREEZER_F = new Map([
    [1, 7],
    [2, 6],
    [3, 5],
    [4, 4],
    [5, 3],
    [6, 2],
    [7, 1],
    [8, 0],
    [9, -1],
    [10, -2],
    [11, -3],
    [12, -7],
    [13, -12],
    [14, -15],
    [15, -17],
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

    protected tables(unit: TemperatureUnit) {
        return unit === 'F' ? { fridge: FRIDGE_F, freezer: FREEZER_F } : { fridge: FRIDGE_C, freezer: FREEZER_C }
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
        this.setConfig(allowExtendedType({ ...this.deviceConfig, components: this.components(unit) }))
    }

    protected components(unit: TemperatureUnit): Record<string, ComponentInfo> {
        const { fridge, freezer } = this.tables(unit)
        return allowExtendedType({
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
            fridge_door: {
                platform: 'binary_sensor',
                device_class: 'door',
                unique_id: '$deviceid-fridge_door',
                state_topic: '$this/fridge_door',
                name: 'Fridge door',
            },
            freezer_door: {
                platform: 'binary_sensor',
                device_class: 'door',
                unique_id: '$deviceid-freezer_door',
                state_topic: '$this/freezer_door',
                name: 'Freezer door',
            },
            express_freeze: {
                platform: 'switch',
                icon: 'mdi:snowflake',
                unique_id: '$deviceid-express_freeze',
                state_topic: '$this/express_freeze',
                command_topic: '$this/express_freeze/set',
                name: 'Express Freeze',
            },
            fresh_air_filter: {
                platform: 'sensor',
                device_class: 'enum',
                icon: 'mdi:air-filter',
                unique_id: '$deviceid-fresh_air_filter',
                state_topic: '$this/fresh_air_filter',
                name: 'Pure N Fresh',
                options: FRESH_AIR_MODES.options,
            },
            fresh_air_filter_replace: {
                platform: 'binary_sensor',
                device_class: 'problem',
                entity_category: 'diagnostic',
                icon: 'mdi:air-filter',
                unique_id: '$deviceid-fresh_air_filter_replace',
                state_topic: '$this/fresh_air_filter_replace',
                name: 'Pure N Fresh filter health',
            },
            smart_learner: {
                platform: 'switch',
                icon: 'mdi:brain',
                unique_id: '$deviceid-smart_learner',
                state_topic: '$this/smart_learner',
                command_topic: '$this/smart_learner/set',
                name: 'Smart Learner',
            },
            panel_lock: {
                platform: 'binary_sensor',
                icon: 'mdi:lock',
                unique_id: '$deviceid-panel_lock',
                state_topic: '$this/panel_lock',
                name: 'Control panel locked',
            },
        })
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        if (buf.length === 4 && buf[0] === 0x10 && buf[1] === 0xa8) {
            const compartment = DOOR_COMPARTMENTS[buf[2]]
            if (compartment && (buf[3] === 0 || buf[3] === 1)) {
                this.publishProperty(compartment, buf[3] === 1 ? 'ON' : 'OFF')
            }
            return
        }

        if (!this.processCommonStatus(buf, 0x10, STATUS_LENGTH, this.processStatus)) {
            if (buf[0] === 0x10 && (buf[1] === 0xeb || buf[1] === 0xec)) {
                this.log(`unexpected ${buf.subarray(0, 2).toString('hex')} status length ${buf.length}`)
            }
        }
    }

    processStatus(curStatus: Buffer) {
        const status = unpackStatus(curStatus)
        const unit: TemperatureUnit = status.tempUnit ? 'C' : 'F'
        this.setTemperatureUnit(unit)
        const { fridge, freezer } = this.tables(unit)

        this.publishProperty('fridge_setpoint', fridge.get(status.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', freezer.get(status.freezerSetpoint))
        this.publishProperty('door', status.anyDoorOpen === 1 ? 'ON' : 'OFF')
        this.publishProperty('express_freeze', status.expressFreeze === EXPRESS_ON ? 'ON' : 'OFF')
        this.publishProperty('fresh_air_filter', FRESH_AIR_MODES.map(status.freshAirFilter))
        this.publishProperty('fresh_air_filter_replace', status.freshAirFilter === FRESH_AIR_REPLACE ? 'ON' : 'OFF')
        this.publishProperty('smart_learner', status.smartCare === 1 ? 'ON' : 'OFF')
        this.publishProperty('panel_lock', status.displayLock === DISPLAY_LOCKED ? 'ON' : 'OFF')

        // An open aggregate cannot identify a side; closed also recovers a missed close event.
        if (status.anyDoorOpen === 0) {
            for (const compartment of Object.values(DOOR_COMPARTMENTS)) this.publishProperty(compartment, 'OFF')
        }
    }

    sendSetting(setting: Partial<Status>) {
        this.send(Buffer.concat([Buffer.from('F017', 'hex'), packStatus(setting, COMMAND_LENGTH)]))
    }

    setProperty(prop: string, mqttValue: string) {
        // We shouldn't receive any setProperty calls before the temperatureUnit is set. But let's be safe
        const unit = this.temperatureUnit || 'C'
        const { fridge, freezer } = this.tables(unit)

        if (prop === 'fridge_setpoint' || prop === 'freezer_setpoint') {
            const isFridge = prop === 'fridge_setpoint'
            const raw = inverseLookup(isFridge ? fridge : freezer, Number(mqttValue))
            if (raw === undefined) {
                this.log(`${prop}: no ${unit} code for ${mqttValue}`)
                return
            }
            const setting: Partial<Status> = { tempUnit: unit === 'C' ? 1 : 0 }
            if (isFridge) setting.fridgeSetpoint = raw
            else setting.freezerSetpoint = raw
            this.sendSetting(setting)
        } else if (prop === 'express_freeze') {
            this.sendSetting({ expressFreeze: mqttValue === 'ON' ? EXPRESS_ON : EXPRESS_OFF })
        } else if (prop === 'smart_learner') {
            this.sendSetting({ smartCare: mqttValue === 'ON' ? 1 : 0 })
        } else {
            this.log(`Unknown property ${prop}`)
        }
    }
}
