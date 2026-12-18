import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { packStatus, type Status, type TemperatureUnit, unpackStatus } from './fridge_common'
import { Enum } from '@/util/enum'

// LG LRFS28XBS, 3-door French door refrigerator.
//
// Reports the first 18 STATUS_FIELDS. F017 writes use the same layout, 41 bytes, 0xFF meaning
// "leave unchanged".
//
// 10A8 <compartment> <0=closed 1=open> accompanies a door change. Both upper doors report as
// compartment 1; the freezer drawer is compartment 2.

const STATUS_LEN = 18
const SETTING_LEN = 41

const EXPRESS = Enum.of({ OFF: 1, ON: 2 })
const ON_OFF = Enum.of({ OFF: 0, ON: 1 })

// The app also lists Peak Energy Saver, but refuses to select it without a utility demand response event.
const SMART_GRID = Enum.of({ 'Not In Use': 0, 'Seasonal Energy Saver': 2 })

const DOOR_COMPARTMENTS: Record<number, string> = { 1: 'fridge_door', 2: 'freezer_door' }

const WATER_FILTER_REPLACE_FROM = 6
const WATER_FILTER_MAX = 12

// Setpoint tables from the modelJson. Fahrenheit is linear, Celsius is not.
const FRIDGE_F = new Map(Array.from({ length: 11 }, (_, i) => [i + 1, 43 - i]))
const FREEZER_F = new Map(Array.from({ length: 13 }, (_, i) => [i + 1, 5 - i]))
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

function tables(unit: TemperatureUnit) {
    return unit === 'F' ? { fridge: FRIDGE_F, freezer: FREEZER_F } : { fridge: FRIDGE_C, freezer: FREEZER_C }
}

function range(table: Map<number, number>, unit: TemperatureUnit) {
    const values = [...table.values()]
    return { unit_of_measurement: unit === 'F' ? '°F' : '°C', min: Math.min(...values), max: Math.max(...values) }
}

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
        const { fridge, freezer } = tables(unit)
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
                    express_freeze: {
                        platform: 'switch',
                        icon: 'mdi:snowflake',
                        unique_id: '$deviceid-express_freeze',
                        state_topic: '$this/express_freeze',
                        command_topic: '$this/express_freeze/set',
                        name: 'Ice Plus',
                    },
                    sabbath_mode: {
                        platform: 'switch',
                        icon: 'mdi:candle',
                        unique_id: '$deviceid-sabbath_mode',
                        state_topic: '$this/sabbath_mode',
                        command_topic: '$this/sabbath_mode/set',
                        name: 'Sabbath Mode',
                    },
                    smart_learner: {
                        platform: 'switch',
                        icon: 'mdi:brain',
                        unique_id: '$deviceid-smart_learner',
                        state_topic: '$this/smart_learner',
                        command_topic: '$this/smart_learner/set',
                        name: 'Smart Learner',
                    },
                    smart_grid: {
                        platform: 'select',
                        icon: 'mdi:transmission-tower',
                        unique_id: '$deviceid-smart_grid',
                        state_topic: '$this/smart_grid',
                        command_topic: '$this/smart_grid/set',
                        name: 'Smart Grid',
                        options: SMART_GRID.options,
                    },
                    energy_saving: {
                        platform: 'binary_sensor',
                        icon: 'mdi:leaf',
                        unique_id: '$deviceid-energy_saving',
                        state_topic: '$this/energy_saving',
                        name: 'Energy saving running',
                    },
                    water_filter: {
                        platform: 'binary_sensor',
                        device_class: 'problem',
                        entity_category: 'diagnostic',
                        icon: 'mdi:water-opacity',
                        unique_id: '$deviceid-water_filter',
                        state_topic: '$this/water_filter',
                        name: 'Water filter health',
                    },
                    water_filter_months: {
                        platform: 'sensor',
                        entity_category: 'diagnostic',
                        icon: 'mdi:calendar-clock',
                        unique_id: '$deviceid-water_filter_months',
                        state_topic: '$this/water_filter_months',
                        name: 'Water filter months',
                        unit_of_measurement: 'months',
                        suggested_display_precision: 0,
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
                },
            }),
        )
    }

    processAABB(buf: Buffer) {
        if (buf[0] === 0x10 && buf[1] === 0xa8 && buf.length === 4) {
            const door = DOOR_COMPARTMENTS[buf[2]]
            if (door) this.publishProperty(door, ON_OFF.map(buf[3]))
            return
        }

        this.processCommonStatus(buf, 0x10, STATUS_LEN, this.processStatus)
    }

    processStatus(buf: Buffer) {
        const status = unpackStatus(buf)
        const unit: TemperatureUnit = status.tempUnit ? 'C' : 'F'
        this.setTemperatureUnit(unit)
        const { fridge, freezer } = tables(unit)

        this.publishProperty('fridge_setpoint', fridge.get(status.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', freezer.get(status.freezerSetpoint))
        this.publishProperty('express_freeze', EXPRESS.map(status.expressFreeze))
        this.publishProperty('sabbath_mode', ON_OFF.map(status.sabbathMode))
        this.publishProperty('smart_learner', ON_OFF.map(status.smartCare))
        this.publishProperty('smart_grid', SMART_GRID.map(status.smartSaving))
        this.publishProperty('energy_saving', ON_OFF.map(status.smartSavingRun))

        const months = status.waterFilter <= WATER_FILTER_MAX ? status.waterFilter : undefined
        this.publishProperty('water_filter_months', months)
        this.publishProperty(
            'water_filter',
            months === undefined ? undefined : months >= WATER_FILTER_REPLACE_FROM ? 'ON' : 'OFF',
        )

        // The aggregate can't tell which compartment is open, but it can tell that both are closed.
        if (status.anyDoorOpen !== 1) {
            for (const door of Object.values(DOOR_COMPARTMENTS)) this.publishProperty(door, 'OFF')
        }
    }

    setProperty(prop: string, mqttValue: string) {
        const setting = this.encodeSetting(prop, mqttValue)
        if (!setting) {
            this.log(`${prop}: cannot be set to ${mqttValue}`)
            return
        }

        // The app always writes 0 to these fields.
        const body = packStatus(
            { dispenserMode: 0, dispenserCapacity: 0, dispenserUnit: 0, monDataNumber: 0, ...setting },
            SETTING_LEN,
        )
        body[31] = 0
        this.send(Buffer.concat([Buffer.from('F017', 'hex'), body]))
    }

    private encodeSetting(prop: string, value: string): Partial<Status> | undefined {
        const single = (field: keyof Status, raw: number | undefined) =>
            raw === undefined ? undefined : { [field]: raw }

        switch (prop) {
            case 'fridge_setpoint':
            case 'freezer_setpoint': {
                // Without a status report the setpoint's unit is unknown.
                const unit = this.temperatureUnit
                if (!unit) return undefined
                const isFridge = prop === 'fridge_setpoint'
                const table = isFridge ? tables(unit).fridge : tables(unit).freezer
                const raw = [...table].find(([, degrees]) => degrees === parseFloat(value))?.[0]
                const setting = single(isFridge ? 'fridgeSetpoint' : 'freezerSetpoint', raw)
                return setting && { ...setting, tempUnit: unit === 'F' ? 0 : 1 }
            }
            case 'express_freeze':
                return single('expressFreeze', EXPRESS.unmap(value))
            case 'sabbath_mode':
                return single('sabbathMode', ON_OFF.unmap(value))
            case 'smart_learner':
                return single('smartCare', ON_OFF.unmap(value))
            case 'smart_grid':
                return single('smartSaving', SMART_GRID.unmap(value))
            default:
                return undefined
        }
    }
}
