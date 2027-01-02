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
    packStatus,
    type Status,
    type TemperatureUnit,
    unpackStatus,
} from './fridge_common'

// LG GSXE80PYBD, side-by-side with Door-in-Door and ice/water dispenser (modem RTK_RTL8720cm).
//
// Confirmed against the LG app through the rethink bridge. Bytes beyond STATUS_FIELDS:
//   [30] night view                 [92] AI Saving Mode enabled
//   [93] AI Saving Mode in effect   [94] AI Saving Mode running
// [25] craftIce reads "6 balls", but this model has no Craft Ice maker.
//
// Sent by the fridge itself, every 15 minutes:
//   10AF <minutes> <Wh: u16>        energy used in that time
//   10C5 <seq> <count> <records>    6-byte records <id> <recent: u16> <?> <total: u16>
//
// Unlike 2RES1VE61PFA2 it sends no 10A8 door events: the three doors share the aggregate flag.
const STATUS_LENGTH = 95
const NIGHT_VIEW = 30
const AI_SAVING_ENABLED = 92
const AI_SAVING_EFFECT = 93
const AI_SAVING_RUNNING = 94

const COMMAND_LENGTH = 120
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

// The Door-in-Door counts as the fridge door.
const USAGE_RECORDS: Record<number, string> = {
    0x01: 'fridge_door_openings',
    0x03: 'freezer_door_openings',
    0x11: 'fridge_door_open_time',
    0x13: 'freezer_door_open_time',
}

const WATER_FILTER_STATUS = Enum.of({
    Good: [0, 1, 2, 3, 4, 5],
    Replace: [6, 7, 8, 9, 10, 11, 12],
})

const NIGHT_VIEW_OPTIONS = Enum.of({
    Off: 0,
    'Every day': 1,
    'Sunset to sunrise': 2,
    Custom: 3,
})

// Max Saving is the automatic variant. The app can also run it on a schedule (mode 3 plus start and end
// times), which the status doesn't tell apart.
const AI_SAVING_COMMANDS = Enum.of({
    Off: 0,
    'Balanced Saving': 1,
    'Max Saving': 2,
})

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined
    aiSavingEnabled = false
    // HA's energy dashboard needs a running total, see 2REBGLUB_2P__
    energyWh = 0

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
                    express_cool: {
                        platform: 'switch',
                        unique_id: '$deviceid-express_cool',
                        state_topic: '$this/express_cool',
                        command_topic: '$this/express_cool/set',
                        icon: 'mdi:snowflake-variant',
                        name: 'Express Cool',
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
                    express_freeze: {
                        platform: 'switch',
                        unique_id: '$deviceid-express_freeze',
                        state_topic: '$this/express_freeze',
                        command_topic: '$this/express_freeze/set',
                        icon: 'mdi:snowflake',
                        name: 'Express Freeze',
                    },
                    ai_saving_mode: {
                        platform: 'select',
                        unique_id: '$deviceid-ai_saving_mode',
                        state_topic: '$this/ai_saving_mode',
                        command_topic: '$this/ai_saving_mode/set',
                        icon: 'mdi:leaf',
                        name: 'AI Saving Mode',
                        options: AI_SAVING_COMMANDS.options,
                    },
                    ai_saving_running: {
                        platform: 'binary_sensor',
                        device_class: 'running',
                        unique_id: '$deviceid-ai_saving_running',
                        state_topic: '$this/ai_saving_running',
                        name: 'AI Saving running',
                    },
                    smart_learner: {
                        platform: 'switch',
                        unique_id: '$deviceid-smart_learner',
                        state_topic: '$this/smart_learner',
                        command_topic: '$this/smart_learner/set',
                        icon: 'mdi:brain',
                        name: 'Smart Learner',
                    },
                    night_view: {
                        platform: 'sensor',
                        device_class: 'enum',
                        unique_id: '$deviceid-night_view',
                        state_topic: '$this/night_view',
                        icon: 'mdi:weather-night',
                        name: 'Night view',
                        options: NIGHT_VIEW_OPTIONS.options,
                    },
                    door: {
                        platform: 'binary_sensor',
                        device_class: 'door',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                    },
                    fridge_door_openings: {
                        platform: 'sensor',
                        unique_id: '$deviceid-fridge_door_openings',
                        state_topic: '$this/fridge_door_openings',
                        state_class: 'total_increasing',
                        icon: 'mdi:door-open',
                        name: 'Fridge door openings',
                    },
                    fridge_door_open_time: {
                        platform: 'sensor',
                        device_class: 'duration',
                        unique_id: '$deviceid-fridge_door_open_time',
                        state_topic: '$this/fridge_door_open_time',
                        unit_of_measurement: 's',
                        state_class: 'total_increasing',
                        name: 'Fridge door open time',
                    },
                    freezer_door_openings: {
                        platform: 'sensor',
                        unique_id: '$deviceid-freezer_door_openings',
                        state_topic: '$this/freezer_door_openings',
                        state_class: 'total_increasing',
                        icon: 'mdi:door-open',
                        name: 'Freezer door openings',
                    },
                    freezer_door_open_time: {
                        platform: 'sensor',
                        device_class: 'duration',
                        unique_id: '$deviceid-freezer_door_open_time',
                        state_topic: '$this/freezer_door_open_time',
                        unit_of_measurement: 's',
                        state_class: 'total_increasing',
                        name: 'Freezer door open time',
                    },
                    water_filter_status: {
                        platform: 'sensor',
                        device_class: 'enum',
                        entity_category: 'diagnostic',
                        unique_id: '$deviceid-water_filter_status',
                        state_topic: '$this/water_filter_status',
                        name: 'Water filter',
                        icon: 'mdi:water-check',
                        options: WATER_FILTER_STATUS.options,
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
                    energy: {
                        platform: 'sensor',
                        device_class: 'energy',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        unit_of_measurement: 'Wh',
                        state_class: 'total_increasing',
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
        if (buf[0] !== 0x10) return

        if (buf[1] === 0xaf && buf.length >= 5) this.processEnergy(buf.readUInt16BE(3))
        else if (buf[1] === 0xc5 && buf.length >= 4) this.processUsage(buf.subarray(2))
    }

    processStatus(curStatus: Buffer) {
        const status = unpackStatus(curStatus)
        const unit = status.tempUnit ? 'C' : 'F'
        this.setTemperatureUnit(unit)

        this.publishProperty('fridge_setpoint', convertFridgeTemperature(unit, status.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', convertFreezerTemperature(unit, status.freezerSetpoint))
        this.publishProperty('express_cool', status.expressCool === 1 ? 'ON' : 'OFF')
        this.publishProperty('express_freeze', status.expressFreeze === 2 ? 'ON' : 'OFF')
        this.publishProperty('smart_learner', status.smartCare === 1 ? 'ON' : 'OFF')
        this.publishProperty('night_view', NIGHT_VIEW_OPTIONS.map(curStatus[NIGHT_VIEW]))
        this.publishProperty('door', status.anyDoorOpen === 1 ? 'ON' : 'OFF')
        this.publishProperty('water_filter_months', status.waterFilter <= 12 ? status.waterFilter : undefined)
        this.publishProperty('water_filter_status', WATER_FILTER_STATUS.map(status.waterFilter))
        this.processAiSaving(curStatus)
    }

    processAiSaving(curStatus: Buffer) {
        this.aiSavingEnabled = curStatus[AI_SAVING_ENABLED] === 1
        this.publishProperty('ai_saving_running', curStatus[AI_SAVING_RUNNING] === 1 ? 'ON' : 'OFF')

        if (!this.aiSavingEnabled) this.publishProperty('ai_saving_mode', 'Off')
        // 0 means paused, e.g. by an express mode: the selected mode isn't reported, but it's still in place
        else if (curStatus[AI_SAVING_EFFECT] !== 0)
            this.publishProperty('ai_saving_mode', AI_SAVING_COMMANDS.map(curStatus[AI_SAVING_EFFECT]))
    }

    processEnergy(wh: number) {
        this.energyWh += wh
        // published only once the config exists, like everything else
        if (this.temperatureUnit) this.publishProperty('energy', this.energyWh)
    }

    processUsage(report: Buffer) {
        if (!this.temperatureUnit) return
        const count = report[1]
        for (let i = 0; i < count; i++) {
            const record = report.subarray(2 + i * 6, 2 + i * 6 + 6)
            if (record.length < 6) return
            const prop = USAGE_RECORDS[record[0]]
            if (prop) this.publishProperty(prop, record.readUInt16BE(4))
        }
    }

    sendSetting(setting: Partial<Status>) {
        const payload = packStatus(setting, COMMAND_LENGTH)
        for (const [offset, value] of Object.entries(COMMAND_FIXED)) payload[Number(offset)] = value
        this.send(Buffer.concat([Buffer.from('F017', 'hex'), payload]))
    }

    sendAiSaving(mode: number) {
        // the trailing 12 bytes are the start and end times of the scheduled mode
        this.send(Buffer.concat([Buffer.from('F010070D', 'hex'), Buffer.from([mode]), Buffer.alloc(12)]))
    }

    setProperty(prop: string, mqttValue: string) {
        // We shouldn't receive any setProperty calls before the temperatureUnit is set. But let's be safe
        const unit = this.temperatureUnit || 'C'
        const tempUnit = unit === 'C' ? 1 : 0

        if (prop === 'fridge_setpoint') {
            this.sendSetting({ tempUnit, fridgeSetpoint: convertFridgeTemperature(unit, Number(mqttValue)) })
        } else if (prop === 'freezer_setpoint') {
            this.sendSetting({ tempUnit, freezerSetpoint: convertFreezerTemperature(unit, Number(mqttValue)) })
        } else if (prop === 'express_cool') {
            this.sendSetting({ expressCool: mqttValue === 'ON' ? 1 : 0 })
        } else if (prop === 'express_freeze') {
            this.sendSetting({ expressFreeze: mqttValue === 'ON' ? 2 : 1 })
        } else if (prop === 'smart_learner') {
            // the app treats them as alternatives, and turns AI Saving Mode off before enabling Smart Learner
            if (mqttValue === 'ON' && this.aiSavingEnabled) this.sendAiSaving(0)
            this.sendSetting({ smartCare: mqttValue === 'ON' ? 1 : 0 })
        } else if (prop === 'ai_saving_mode') {
            const mode = AI_SAVING_COMMANDS.unmap(mqttValue)
            if (mode !== undefined) this.sendAiSaving(mode)
        }
    }
}
