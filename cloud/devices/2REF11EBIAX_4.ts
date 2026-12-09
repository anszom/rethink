import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'

const STATUS_LENGTH = 97

const FLEX_OPTIONS: Record<number, string> = {
    1: 'Chilled Wine',
    2: 'Deli/Snacks',
    3: 'Cold Drink',
    4: 'Meat/Seafood',
    5: 'Freezer',
}

// Read-only support based on locally captured appliance traffic.
// Fahrenheit temperature mappings verified at two setpoints.
// Remote control commands have not yet been verified.

export default class Device extends AABBDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)

        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Fridge' }),
                components: {
                    fridge_setpoint: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        unique_id: '$deviceid-fridge_setpoint',
                        state_topic: '$this/fridge_setpoint',
                        unit_of_measurement: '\u00b0F',
                        name: 'Fridge temperature setpoint',
                    },
                    freezer_setpoint: {
                        platform: 'sensor',
                        device_class: 'temperature',
                        unique_id: '$deviceid-freezer_setpoint',
                        state_topic: '$this/freezer_setpoint',
                        unit_of_measurement: '\u00b0F',
                        name: 'Freezer temperature setpoint',
                    },
                    flex_setpoint: {
                        platform: 'sensor',
                        unique_id: '$deviceid-flex_setpoint',
                        state_topic: '$this/flex_setpoint',
                        icon: 'mdi:thermometer',
                        name: 'Full-Convert Drawer',
                    },
                    door: {
                        platform: 'binary_sensor',
                        device_class: 'door',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                    },
                    ice_plus: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-ice_plus',
                        state_topic: '$this/ice_plus',
                        icon: 'mdi:snowflake',
                        name: 'Ice Plus',
                    },
                    panel_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-panel_lock',
                        state_topic: '$this/panel_lock',
                        icon: 'mdi:lock',
                        name: 'Control panel locked',
                    },
                    cubed_ice: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-cubed_ice',
                        state_topic: '$this/cubed_ice',
                        icon: 'mdi:ice-cube',
                        name: 'Cubed Ice',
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

    processStatus(status: Buffer) {
        if (status.length !== STATUS_LENGTH) return

        // Fahrenheit mode only, pending Celsius validation.
        if (status[8] === 0) {
            if (status[1] !== 0xff) this.publishProperty('fridge_setpoint', 44 - status[1])

            if (status[2] !== 0xff) this.publishProperty('freezer_setpoint', 6 - status[2])
        }

        if (status[3] === 1 || status[3] === 2) this.publishProperty('ice_plus', status[3] === 2 ? 'ON' : 'OFF')

        if (status[7] === 0 || status[7] === 1) this.publishProperty('door', status[7] === 1 ? 'ON' : 'OFF')

        if (status[10] === 1 || status[10] === 2) this.publishProperty('panel_lock', status[10] === 2 ? 'ON' : 'OFF')

        this.publishProperty('flex_setpoint', FLEX_OPTIONS[status[13]] ?? 'Unknown')

        if (status[96] === 0 || status[96] === 1) this.publishProperty('cubed_ice', status[96] === 1 ? 'ON' : 'OFF')
    }

    setProperty(prop: string, _mqttValue: string) {
        console.warn(`Read-only refrigerator property: ${prop}`)
    }
}
