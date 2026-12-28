import DhumDevice from './dhum_common'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection, type DeviceDiscovery } from '../homeassistant'
import { type Metadata } from '../thinq'
import { Enum } from '@/util/enum'
import { addConfigSwitchField, addSelectField, ON_OFF } from './ac/tlv_entities'

const MODES = Enum.of({
    'Smart Plus': 86,
    Silent: 19,
    Spot: 20,
    'Fast Laundry': 85,
    Custom: 22, // the unit offers it once it has been set up in the app
})

const FAN_SPEEDS = Enum.of({
    auto: 8,
    low: 2,
    medium: 4,
    high: 6,
    turbo: 7,
})

const AIR_DIRECTIONS = Enum.of({
    Wide: 0,
    Multipurpose: 1,
    Focused: 2,
    'Up-down': 3,
})

const LIGHT_COLORS = Enum.of({
    White: 0,
    'Marine Blue': 1,
    'Lawn Green': 2,
    'Salmon Pink': 3,
    Lavender: 4,
    Sky: 5,
    Sunlight: 6,
    'Magenta Pink': 7,
})

/**
 * LG Dehumidifier DHUM_231006_WW (deviceType 403)
 */
export default class Device extends DhumDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { modes: MODES, fanSpeeds: FAN_SPEEDS, silentModes: new Set(), sleepTimerHours: 8 })
    }

    addFeatures(config: DeviceDiscovery) {
        Object.assign(config.components, {
            swing: {
                platform: 'select',
                unique_id: '$deviceid-swing',
                name: 'Air direction',
                icon: 'mdi:arrow-expand-vertical',
                options: AIR_DIRECTIONS.options,
            },
            temperature: {
                platform: 'sensor',
                unique_id: '$deviceid-temperature',
                name: 'Temperature',
                device_class: 'temperature',
                unit_of_measurement: '°C',
                state_class: 'measurement',
            },
            child_lock: {
                platform: 'switch',
                unique_id: '$deviceid-child_lock',
                name: 'Child lock',
                icon: 'mdi:lock',
            },
        })

        // tank state in the unit's complete status (no 0x2b2 there): 0 = not full, 1 = full, stopped, 2 = full, fan on
        this.addField(config, {
            id: 0x186,
            name: '',
            comp: 'bucket_full',
            writable: false,
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
        })

        // air direction (0x189)
        this.addField(config, {
            id: 0x189,
            name: '',
            comp: 'swing',
            read_xform: (raw) => AIR_DIRECTIONS.map(raw),
            write_xform: (val) => AIR_DIRECTIONS.unmap(val),
            write_attach: [0x1f7, 0x1f9],
        })

        // room temperature (0x1fd), wire value is °C×2 (verified: 49 → 24.5°C)
        this.addField(config, {
            id: 0x1fd,
            name: '',
            comp: 'temperature',
            writable: false,
            read_xform: (raw) => raw / 2,
        })

        // child lock (0x3a9: 0=OFF, 1=ON)
        this.addField(config, {
            id: 0x3a9,
            name: '',
            comp: 'child_lock',
            ...ON_OFF,
            write_attach: [0x1f7, 0x1f9],
        })

        // screen (0x21f) and button sound (0x3a0), both inverted: 0=on, 1=off (verified by live capture)
        addConfigSwitchField(this, config, 0x21f, 'display', 'Display', 'mdi:monitor-screenshot', 0, 1)
        addConfigSwitchField(this, config, 0x3a0, 'bell', 'Button sound', 'mdi:volume-high', 0, 1)

        addSelectField(
            this,
            config,
            0x3e0,
            'light_color',
            'Bucket light color',
            'mdi:palette',
            LIGHT_COLORS.options,
            LIGHT_COLORS,
        )
    }
}
