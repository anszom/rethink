import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'

// LFXS26973S French Door Refrigerator.
//
// Uses 2REF11EIDA__4's start query, but reports a 15-byte status block with its own setpoint
// encoding. Read-only: the command format has not been captured.
//
// Status block offsets (0-indexed), confirmed at the front panel by stepping each setpoint
// through its whole range:
//   [1]  fridge setpoint: °F = 47 - raw, raw 1 (46 °F) to 14 (33 °F)
//   [2]  freezer setpoint: raw 1..13 = 8, 6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -6 °F
//        (the panel skips 7 and -5)
//   [7]  any door open: 0=closed 1=open
//   [8]  temperature unit: 0=°F. The °C encoding has not been seen, so setpoints are
//        published only in °F.

const STATUS_LENGTH = 15
const FREEZER_F = [8, 6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -6]

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
        this.setConfig(
            allowExtendedType({
                ...this.deviceConfig,
                components: {
                    fridge_setpoint: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        unit_of_measurement: '°F',
                        unique_id: '$deviceid-fridge_setpoint',
                        state_topic: '$this/fridge_setpoint',
                        name: 'Fridge temperature',
                    },
                    freezer_setpoint: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        unit_of_measurement: '°F',
                        unique_id: '$deviceid-freezer_setpoint',
                        state_topic: '$this/freezer_setpoint',
                        name: 'Freezer temperature',
                    },
                    door: {
                        platform: 'binary_sensor',
                        device_class: 'door',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        this.processCommonStatus(buf, 0x10, STATUS_LENGTH, this.processStatus)
    }

    processStatus(curStatus: Buffer) {
        const fahrenheit = curStatus[8] === 0
        const fridgeRaw = curStatus[1]
        const freezerRaw = curStatus[2]
        this.publishProperty(
            'fridge_setpoint',
            fahrenheit && fridgeRaw >= 1 && fridgeRaw <= 14 ? 47 - fridgeRaw : undefined,
        )
        this.publishProperty(
            'freezer_setpoint',
            fahrenheit && freezerRaw >= 1 && freezerRaw <= FREEZER_F.length ? FREEZER_F[freezerRaw - 1] : undefined,
        )
        this.publishProperty('door', curStatus[7] === 1 ? 'ON' : 'OFF')
    }
}
