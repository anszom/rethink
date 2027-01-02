import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { packStatus, type Status, type TemperatureUnit, unpackStatus } from './fridge_common'
import { Enum } from '@/util/enum'

// 2REF11EIIDAS2 - LG LRFXS2503S French door refrigerator
//
// 10EB (initial) / 10EC (previous + current) carry 18-byte records in the shared
// fridge_common STATUS_FIELDS layout:
//   [0] monStatus          - 2=NORMAL observed.
//   [1] fridge setpoint    - 1..11 = 43..33 degF; C table is non-linear (see FRIDGE_C).
//   [2] freezer setpoint   - 1..13 = 5..-7 degF; C table is non-linear (see FREEZER_C).
//   [3] expressFreeze      - 1=off 2=on (shown as "Ice Plus" in the app).
//   [4] freshAirFilter     - 2=Power observed.
//   [5] smartSaving        - 0=off 2=Seasonal Energy Saver (3=Peak unobserved).
//   [6] waterFilter        - months since last reset (3 observed).
//   [7] anyDoorOpen        - 0=closed 1=open, confirmed against 10A8 events.
//   [8] tempUnit           - 0=Fahrenheit 1=Celsius (inverted vs the model JSON enum).
//   [9] smartSavingRun     - 0 observed.
//   [10] displayLock       - 0 observed.
//   [11] activeSaving      - 255 (IGNORE).
//   [12] ecoFriendly       - 255 (IGNORE).
//   [13] convertibleTemp   - 255 (IGNORE): this unit has no convertible drawer.
//   [14] sabbathMode       - 0/1, confirmed by toggling Sabbath in the app.
//   [15] dualFridge        - 255 (IGNORE).
//   [16] expressCool       - 255 (IGNORE).
//   [17] smartCare         - 0/1 = "Smart Learner" in the app.
//
// F017 writes the same layout, 41 bytes, 0xFF meaning "leave unchanged"; the LG app
// always sends dispenserMode/Capacity/Unit, monDataNumber and byte 31 as 0.
//
// 10A8 <compartment> <0=closed 1=open> accompanies the 10EC for the same change; only
// compartment 1 (fridge) has been observed so far.
//
// Other packets seen:
// * 10AF: cloud sync frame; bytes 3-4 mirror the setpoints.
// * 1072: preceded the Smart Learner enable, which the cloud answered with F017 [17]=1.
// * F010: all-zero block, purpose unknown.

const STATUS_LEN = 18
const SETTING_LEN = 41

const EXPRESS_ON = 2
const EXPRESS_OFF = 1

const FRESH_AIR_MODES = Enum.of({ Auto: 1, Power: 2 })
const FRESH_AIR_REPLACE = 3

const WATER_FILTER_REPLACE_FROM = 6
const WATER_FILTER_MAX = 12

function waterFilterProblem(months: number) {
    if (months > WATER_FILTER_MAX) return undefined
    return months >= WATER_FILTER_REPLACE_FROM ? 'ON' : 'OFF'
}

const SMART_GRID_OPTIONS = Enum.of({
    'Not In Use': 0,
    'Seasonal Energy Saver': 2,
    'Peak Energy Saver': 3,
})

const DOOR_COMPARTMENTS: Record<number, string> = { 1: 'fridge_door', 2: 'freezer_door' }

// Tables transcribed from the model JSON valueMapping labels for this model.
const FRIDGE_F = new Map<number, number>()
for (let i = 1; i <= 11; i++) FRIDGE_F.set(i, 44 - i)
const FREEZER_F = new Map<number, number>()
for (let i = 1; i <= 13; i++) FREEZER_F.set(i, 6 - i)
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
    // HA converts between unit systems, so a °C round-trip can arrive as e.g. 39.99
    // for a table of whole °F values. Take the nearest table entry, but only within
    // half a step so genuinely out-of-range values are still refused.
    let best: number | undefined
    let bestDist = 0.51
    for (const [raw, v] of table) {
        const dist = Math.abs(v - value)
        if (dist < bestDist) {
            best = raw
            bestDist = dist
        }
    }
    return best
}

function range(table: Map<number, number>, unit: TemperatureUnit) {
    const values = [...table.values()]
    return { unit_of_measurement: unit === 'F' ? '°F' : '°C', min: Math.min(...values), max: Math.max(...values) }
}

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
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
                    ice_plus: {
                        platform: 'switch',
                        icon: 'mdi:snowflake',
                        unique_id: '$deviceid-ice_plus',
                        state_topic: '$this/ice_plus',
                        command_topic: '$this/ice_plus/set',
                        name: 'Ice Plus',
                    },
                    smart_learner: {
                        platform: 'switch',
                        icon: 'mdi:brain',
                        unique_id: '$deviceid-smart_learner',
                        state_topic: '$this/smart_learner',
                        command_topic: '$this/smart_learner/set',
                        name: 'Smart Learner',
                    },
                    sabbath_mode: {
                        platform: 'switch',
                        icon: 'mdi:book-religion',
                        unique_id: '$deviceid-sabbath_mode',
                        state_topic: '$this/sabbath_mode',
                        command_topic: '$this/sabbath_mode/set',
                        name: 'Sabbath mode',
                    },
                    fresh_air_filter: {
                        platform: 'select',
                        icon: 'mdi:air-filter',
                        unique_id: '$deviceid-fresh_air_filter',
                        state_topic: '$this/fresh_air_filter',
                        command_topic: '$this/fresh_air_filter/set',
                        name: 'Fresh air filter mode',
                        options: FRESH_AIR_MODES.options,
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
                        unique_id: '$deviceid-water_filter_months',
                        state_topic: '$this/water_filter_months',
                        name: 'Water filter months',
                        icon: 'mdi:calendar-clock',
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
        if (buf[0] !== 0x10) return

        if (buf[1] === 0xa8 && buf.length === 4) {
            // 10A8 <compartment> <0=closed 1=open>
            const compartment = DOOR_COMPARTMENTS[buf[2]]
            if (compartment) this.publishProperty(compartment, buf[3] === 1 ? 'ON' : 'OFF')
            return
        }

        if (buf[1] === 0xec && buf.length === 2 + STATUS_LEN * 2) {
            this.processStatus(buf.subarray(2 + STATUS_LEN, 2 + STATUS_LEN * 2))
        } else if (buf[1] === 0xeb && buf.length === 2 + STATUS_LEN) {
            this.processStatus(buf.subarray(2, 2 + STATUS_LEN))
        }
    }

    processStatus(curStatus: Buffer) {
        const status = unpackStatus(curStatus)
        const unit: TemperatureUnit = status.tempUnit ? 'C' : 'F'
        this.setTemperatureUnit(unit)
        const { fridge, freezer } = this.tables(unit)

        this.publishProperty('fridge_setpoint', fridge.get(status.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', freezer.get(status.freezerSetpoint))
        this.publishProperty('ice_plus', status.expressFreeze === EXPRESS_ON ? 'ON' : 'OFF')
        this.publishProperty('smart_learner', status.smartCare === 1 ? 'ON' : 'OFF')
        this.publishProperty('sabbath_mode', status.sabbathMode === 1 ? 'ON' : 'OFF')

        const freshAirMode = FRESH_AIR_MODES.map(status.freshAirFilter)
        if (freshAirMode !== undefined) this.publishProperty('fresh_air_filter', freshAirMode)

        const smartGrid = SMART_GRID_OPTIONS.map(status.smartSaving)
        if (smartGrid !== undefined) this.publishProperty('smart_grid', smartGrid)

        const waterFilterMonths = status.waterFilter
        this.publishProperty('water_filter', waterFilterProblem(waterFilterMonths))
        this.publishProperty(
            'water_filter_months',
            waterFilterMonths <= WATER_FILTER_MAX ? waterFilterMonths : undefined,
        )

        const anyDoorOpen = status.anyDoorOpen === 1
        if (!anyDoorOpen) {
            for (const compartment of Object.values(DOOR_COMPARTMENTS)) {
                this.publishProperty(compartment, 'OFF')
            }
        }
    }

    setProperty(prop: string, mqttValue: string) {
        const unit = this.temperatureUnit || 'F'
        const { fridge, freezer } = this.tables(unit)

        const setting: Partial<Status> = {}

        if (prop === 'fridge_setpoint' || prop === 'freezer_setpoint') {
            const isFridge = prop === 'fridge_setpoint'
            const raw = inverseLookup(isFridge ? fridge : freezer, Number(mqttValue))
            if (raw === undefined) {
                this.log(`${prop}: no ${unit} code for ${mqttValue}`)
                return
            }
            if (isFridge) setting.fridgeSetpoint = raw
            else setting.freezerSetpoint = raw
            setting.tempUnit = unit === 'C' ? 1 : 0
        } else if (prop === 'ice_plus') {
            setting.expressFreeze = mqttValue === 'ON' ? EXPRESS_ON : EXPRESS_OFF
        } else if (prop === 'smart_learner') {
            setting.smartCare = mqttValue === 'ON' ? 1 : 0
        } else if (prop === 'sabbath_mode') {
            setting.sabbathMode = mqttValue === 'ON' ? 1 : 0
        } else if (prop === 'fresh_air_filter') {
            const code = FRESH_AIR_MODES.unmap(mqttValue)
            if (code === undefined) {
                this.log(`${prop}: cannot be set to ${mqttValue}`)
                return
            }
            setting.freshAirFilter = code
        } else if (prop === 'smart_grid') {
            const code = SMART_GRID_OPTIONS.unmap(mqttValue)
            if (code === undefined) {
                this.log(`Unexpected value ${mqttValue}`)
                return
            }
            setting.smartSaving = code
        } else {
            this.log(`Unknown property ${prop}`)
            return
        }

        this.send(this.buildSetting(setting))
    }

    // Mirrors the LG app: the constant 0s at 21/22/23/26/31 were present in every
    // observed F017, including plain setpoint writes.
    private buildSetting(setting: Partial<Status>) {
        const body = packStatus(
            { dispenserMode: 0, dispenserCapacity: 0, dispenserUnit: 0, monDataNumber: 0, ...setting },
            SETTING_LEN,
        )
        body[31] = 0
        return Buffer.concat([Buffer.from('F017', 'hex'), body])
    }
}
