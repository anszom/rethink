import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { convertFreezerTemperature, convertFridgeTemperature, type TemperatureUnit } from './fridge_common'

// 2REFTADBN3__U - 65-byte AABB refrigerator status record (deviceType 101,
// clip_ble_v2.9.244). Same field order as the 68-byte family (2REFTBDII4P_U,
// fridge_common STATUS_FIELDS), three bytes shorter.
//
// The appliance answers the family-wide F0ED status request with a 10EB
// record, and once its frames are acked it pushes a 10EC (previous + current
// record) on every change. Without acks it repeats each frame six times and
// then stops reporting.
//
// Confirmed offsets (0-indexed within each 65-byte record), checked live
// against the panel and by opening each door:
//   [1]  fridge target: 8-C / 44-F (6 = 2 C)
//   [2]  freezer target: -14-C / 6-F (4 = -18 C)
//   [3]  express freeze: 1=off, 2=on (only 1 observed)
//   [7]  any door open: 0=closed, 1=open (fridge and freezer doors both
//        set it; they are not reported separately)
//   [8]  temperature unit: 0=F, 1=C
//
// Read-only for now: F017 writes have not been captured for this model.

const STATUS_LENGTH = 65

export default class Device extends AABBDevice {
    readonly deviceConfig: DeviceDiscovery
    temperatureUnit: TemperatureUnit | undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.deviceConfig = HADevice.config(meta, { name: 'LG Fridge' })
    }

    setTemperatureUnit(unit: TemperatureUnit) {
        if (this.temperatureUnit === unit) return

        this.temperatureUnit = unit
        const unit_of_measurement = unit === 'C' ? '°C' : '°F'
        this.setConfig(
            allowExtendedType({
                ...this.deviceConfig,
                components: {
                    door: {
                        platform: 'binary_sensor',
                        device_class: 'door',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                    },
                    fridge_setpoint: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        unique_id: '$deviceid-fridge_setpoint',
                        state_topic: '$this/fridge_setpoint',
                        name: 'Fridge temperature',
                        unit_of_measurement,
                    },
                    freezer_setpoint: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        unique_id: '$deviceid-freezer_setpoint',
                        state_topic: '$this/freezer_setpoint',
                        name: 'Freezer temperature',
                        unit_of_measurement,
                    },
                    express_freeze: {
                        platform: 'binary_sensor',
                        icon: 'mdi:snowflake',
                        unique_id: '$deviceid-express_freeze',
                        state_topic: '$this/express_freeze',
                        name: 'Express Freeze',
                    },
                },
            }),
        )
    }

    start() {
        // Family-wide read-only status request, so Home Assistant is populated
        // straight after (re)connecting.
        this.send(Buffer.from('F0ED1211010000010400', 'hex'))
    }

    processAABB(buf: Buffer) {
        if (buf.length === 2 + STATUS_LENGTH * 2 && buf[0] === 0x10 && buf[1] === 0xec) {
            this.processStatus(buf.subarray(2 + STATUS_LENGTH, 2 + STATUS_LENGTH * 2))
        }

        if (buf.length === 2 + STATUS_LENGTH && buf[0] === 0x10 && buf[1] === 0xeb) {
            this.processStatus(buf.subarray(2, 2 + STATUS_LENGTH))
        }
    }

    processStatus(status: Buffer) {
        const unit: TemperatureUnit = status[8] ? 'C' : 'F'
        this.setTemperatureUnit(unit)

        this.publishProperty('door', status[7] === 1 ? 'ON' : 'OFF')
        this.publishProperty('fridge_setpoint', convertFridgeTemperature(unit, status[1]))
        this.publishProperty('freezer_setpoint', convertFreezerTemperature(unit, status[2]))
        this.publishProperty('express_freeze', status[3] === 2 ? 'ON' : 'OFF')
    }
}
