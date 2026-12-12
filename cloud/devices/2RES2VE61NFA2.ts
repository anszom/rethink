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
    type TemperatureUnit,
    unpackStatus,
} from './fridge_common'

// 2RES2VE61NFA2 - LG GS-L6104EV side-by-side refrigerator (ThinQ2, deviceType 101).
//
// Same AABB family as 2RES1VE61NFA2/PFA2: class 0x10, F0ED start. Without acks it repeats its
// 10 0A content-sync envelope plus 10 67 / 10 AF every ~5 s and never sends status, so auto-ack is on.
//
// Status is a 95-byte 10 EB / 10 EC block in the common fridge layout. Checked on the real fridge
// (2026-12-07) by opening the doors and stepping the setpoints on the panel:
//   [1] fridge setpoint, 8 - raw °C (panel 1..7 °C)
//   [2] freezer setpoint, -14 - raw °C (panel -23..-15 °C)
//   Quick presses on the panel are merged into one report, so not every step shows up.
//   [7] any door open, 0/1: the fridge and freezer doors set the same byte
//   [8] unit, 1 = Celsius
// Pulling out the water reservoir changed nothing; the ice maker and reservoir are not reported.
//
// Setpoints are written with the 118-byte F017 command of 2REBGLUB_2P__ / 2REF11EIDG__4: 0xFF everywhere
// (no change) except the fixed bytes and the field being set. Checked on the real fridge (2026-12-12):
// it answers 10 00 17 00, and the next status changes only the setpoint byte. Fridge 3 -> 4 -> 3 °C and
// freezer -19 -> -18 -> -19 °C, in Celsius.
//
// Every 15 minutes the fridge also sends:
//   10 AF <minutes> <Wh: u16>   energy used since the last report (<minutes> is 15, sometimes 16).
//     Checked against a Zigbee plug over 39 h (2026-12-07/08): 1245 Wh reported vs 1343 Wh at the
//     plug, so it reads about 7% low. Published as a running total (see energyWh).
//   10 C5 <seq> <count> <records>  6-byte records <id> <recent: u16> <?> <total: u16>, as on
//     2REBGLUB_2P__: 0x01 door openings, 0x11 seconds the door was open (the fridge's own daily
//     totals, they reset once a day). Records 0x03/0x13 look like the freezer door, not confirmed yet.
//   10 18 01 <xx> <yyyy>  not identified yet.

const STATUS_LENGTH = 95
const DOOR_OPENINGS_RECORD = 0x01
const DOOR_OPEN_TIME_RECORD = 0x11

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

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined
    // the fridge only reports 15-minute amounts, and HA's energy dashboard needs a running total, so
    // this one is summed here; it starts again from 0 whenever the fridge reconnects, which HA treats as
    // a meter reset
    energyWh = 0

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
        // HomeAssistant configuration is published once the temperature unit is known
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
                    energy: {
                        platform: 'sensor',
                        device_class: 'energy',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        unit_of_measurement: 'Wh',
                        state_class: 'total_increasing',
                        name: 'Energy',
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
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        if (this.processCommonStatus(buf, 0x10, STATUS_LENGTH, this.processStatus)) return
        if (buf[0] === 0x10 && buf[1] === 0xaf && buf.length >= 5) return this.processEnergy(buf.readUInt16BE(3))
        if (buf[0] === 0x10 && buf[1] === 0xc5 && buf.length >= 4) return this.processUsage(buf.subarray(2))
        // the content sync, 10 31 modules, 10 67 and 10 18 are expected; anything else is worth a look
        if (buf[0] === 0x10 && ![0x0a, 0x18, 0x31, 0x67].includes(buf[1]))
            console.log(new Date(), '2RES2VE61NFA2 unhandled', buf.toString('hex').toUpperCase())
    }

    processStatus(curStatus: Buffer) {
        const s = unpackStatus(curStatus)
        this.setTemperatureUnit(s.tempUnit ? 'C' : 'F')
        const unit = this.temperatureUnit!
        this.publishProperty('door', s.anyDoorOpen === 1 ? 'ON' : 'OFF')
        this.publishProperty('fridge_setpoint', convertFridgeTemperature(unit, s.fridgeSetpoint))
        this.publishProperty('freezer_setpoint', convertFreezerTemperature(unit, s.freezerSetpoint))
    }

    processEnergy(wh: number) {
        this.energyWh += wh
        // published only once the config exists, like everything else
        if (this.temperatureUnit) this.publishProperty('energy', this.energyWh)
    }

    processUsage(report: Buffer) {
        const count = report[1]
        for (let i = 0; i < count; i++) {
            const record = report.subarray(2 + i * 6, 2 + i * 6 + 6)
            if (record.length < 6) return
            if (record[0] === DOOR_OPENINGS_RECORD) this.publishProperty('door_openings', record.readUInt16BE(4))
            else if (record[0] === DOOR_OPEN_TIME_RECORD) this.publishProperty('door_open_time', record.readUInt16BE(4))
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
        // no setProperty is expected before the unit is known (no config yet), but stay safe
        const unit = this.temperatureUnit || 'C'
        const unitByte = unit === 'C' ? 1 : 0
        const value = Number(mqttValue)
        if (prop === 'fridge_setpoint') {
            const { min, max } = fridgeRange(unit)
            if (Number.isInteger(value) && value >= min && value <= max)
                this.command({ 1: convertFridgeTemperature(unit, value), 8: unitByte })
        } else if (prop === 'freezer_setpoint') {
            const { min, max } = freezerRange(unit)
            if (Number.isInteger(value) && value >= min && value <= max)
                this.command({ 2: convertFreezerTemperature(unit, value), 8: unitByte })
        } else {
            console.warn(`Unknown property ${prop}`)
        }
    }
}
