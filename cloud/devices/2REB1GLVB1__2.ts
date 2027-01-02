import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import {
    convertFreezerTemperature,
    convertFridgeTemperature,
    freezerRange,
    fridgeRange,
    packStatus,
    Status,
    TemperatureUnit,
    unpackStatus,
} from './fridge_common'

const STATUS_LENGTH = 17

// The LG app's F017 command for Eco Friendly, captured through the rethink bridge: 41 bytes, all
// 0xFF ("leave unchanged") except the ecoFriendly byte and these.
const APP_COMMAND_FIXED: Record<number, number> = {
    21: 0x00,
    22: 0x00,
    23: 0x00,
    26: 0x00,
    31: 0x00,
}
const APP_COMMAND_LENGTH = 41
const ECO_FRIENDLY = 12

// 10A8 <compartment> <0=closed 1=open>, as on 2RES1VE61PFA2. Compartment 1 is the fridge door. Compartment 2
// is the freezer door, but on this model it also changes whenever the fridge door moves, so it identifies the
// freezer only while the fridge door is closed. Compartment 0 arrives every few seconds and carries nothing.
const FRIDGE_COMPARTMENT = 1
const FREEZER_COMPARTMENT = 2
// Models aliased to this handler that never send compartment 2 frames. Opening the freezer of a GBB92MCAXP
// (2REB1GLVB1___) sends nothing, so the entity is left out there rather than always reading closed.
const NO_FREEZER_DOOR_MODELS = new Set(['2REB1GLVB1___'])

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    private readonly hasFreezerDoor: boolean
    temperatureUnit: TemperatureUnit | undefined
    fridgeDoorOpen = false
    compartment2Open = false
    statusReportsDoor = false

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
        this.hasFreezerDoor = !NO_FREEZER_DOOR_MODELS.has(meta.modelId)

        // HomeAssistant configuration will be ready once we find out the temperature unit
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
        // set or re-set the temperature unit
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
                    ...(this.hasFreezerDoor
                        ? {
                              freezer_door: {
                                  platform: 'binary_sensor',
                                  device_class: 'door',
                                  unique_id: '$deviceid-freezer_door',
                                  state_topic: '$this/freezer_door',
                                  name: 'Freezer door',
                              },
                          }
                        : {}),
                    eco_friendly: {
                        platform: 'switch',
                        unique_id: '$deviceid-eco_friendly',
                        state_topic: '$this/eco_friendly',
                        command_topic: '$this/eco_friendly/set',
                        icon: 'mdi:leaf',
                        name: 'Eco Friendly',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        if (buf.length === 4 && buf[0] === 0x10 && buf[1] === 0xa8) {
            this.processDoor(buf[2], buf[3])
            return
        }
        this.processCommonStatus(buf, 0x10, STATUS_LENGTH, this.processStatus)
    }

    processDoor(compartment: number, state: number) {
        if (state !== 0 && state !== 1) return

        if (compartment === FRIDGE_COMPARTMENT) {
            this.fridgeDoorOpen = state === 1
            this.publishProperty('fridge_door', this.fridgeDoorOpen ? 'ON' : 'OFF')
        } else if (compartment === FREEZER_COMPARTMENT) {
            this.compartment2Open = state === 1
        } else {
            return
        }

        // Once the fridge door is closed, the last compartment 2 state is the freezer's own.
        if (this.hasFreezerDoor && !this.fridgeDoorOpen)
            this.publishProperty('freezer_door', this.compartment2Open ? 'ON' : 'OFF')
        if (!this.statusReportsDoor) {
            this.publishProperty('door', this.fridgeDoorOpen || this.compartment2Open ? 'ON' : 'OFF')
        }
    }

    processStatus(curStatus: Buffer) {
        const s = unpackStatus(curStatus)
        this.setTemperatureUnit(s.tempUnit ? 'C' : 'F')
        // 1=open, 2=closed. Some fridges always send 0 here, so their Door follows the 10A8 frames instead.
        this.statusReportsDoor = s.anyDoorOpen !== 0
        if (this.statusReportsDoor) {
            this.publishProperty('door', s.anyDoorOpen === 1 ? 'ON' : 'OFF')
            // An open aggregate cannot identify a door; closed also recovers a missed close event.
            if (s.anyDoorOpen !== 1) {
                this.fridgeDoorOpen = false
                this.compartment2Open = false
                this.publishProperty('fridge_door', 'OFF')
                if (this.hasFreezerDoor) this.publishProperty('freezer_door', 'OFF')
            }
        }
        this.publishProperty('fridge_setpoint', convertFridgeTemperature(this.temperatureUnit!, s.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', convertFreezerTemperature(this.temperatureUnit!, s.freezerSetpoint))
        this.publishProperty('express_cool', s.expressCool === 1 ? 'ON' : 'OFF')
        this.publishProperty('express_freeze', s.expressFreeze === 2 ? 'ON' : 'OFF')
        this.publishProperty('eco_friendly', s.ecoFriendly === 1 ? 'ON' : 'OFF')
    }

    sendSetting(setting: Partial<Status>) {
        this.send(Buffer.concat([Buffer.from('F017', 'hex'), packStatus(setting, STATUS_LENGTH)]))
    }

    appCommand(fields: Record<number, number>) {
        const payload = Buffer.alloc(APP_COMMAND_LENGTH, 0xff)
        for (const [index, value] of Object.entries({ ...APP_COMMAND_FIXED, ...fields })) payload[Number(index)] = value
        this.send(Buffer.concat([Buffer.from('F017', 'hex'), payload]))
    }

    setProperty(prop: string, mqttValue: string) {
        // We shouldn't receive any setProperty calls before the temperatureUnit is set. But let's be safe
        const unit = this.temperatureUnit || 'C'

        let setting: Partial<Status> = {
            tempUnit: unit === 'C' ? 1 : 0,
        }

        if (prop === 'fridge_setpoint') {
            setting.fridgeSetpoint = convertFridgeTemperature(unit, Number(mqttValue))
            this.sendSetting(setting)
        } else if (prop === 'freezer_setpoint') {
            setting.freezerSetpoint = convertFreezerTemperature(unit, Number(mqttValue))
            this.sendSetting(setting)
        } else if (prop === 'express_cool') {
            setting.expressCool = mqttValue === 'ON' ? 1 : 0
            this.sendSetting(setting)
        } else if (prop === 'express_freeze') {
            setting.expressFreeze = mqttValue === 'ON' ? 2 : 1
            this.sendSetting(setting)
        } else if (prop === 'eco_friendly') {
            this.appCommand({ [ECO_FRIENDLY]: mqttValue === 'ON' ? 1 : 0 })
        }
    }
}
