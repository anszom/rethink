import DhumDevice from './dhum_common'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection, type DeviceDiscovery } from '../homeassistant'
import { type Metadata } from '../thinq'
import { Enum } from '@/util/enum'

const MODES = Enum.of({
    'Smart Plus': 86,
    Silent: 19,
    Spot: 20,
    'Fast Laundry': 85,
})

const FAN_SPEEDS = Enum.of({
    auto: 8,
    low: 2,
    medium: 4,
    high: 6,
    turbo: 7,
})

/**
 * LG Dehumidifier DHUM_231006_WW (deviceType 403)
 */
export default class Device extends DhumDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { modes: MODES, fanSpeeds: FAN_SPEEDS, silentModes: new Set() })
    }

    addFeatures(config: DeviceDiscovery) {
        // tank state in the unit's complete status (no 0x2b2 there): 0 = not full, 1 = full, stopped, 2 = full, fan on
        this.addField(config, {
            id: 0x186,
            name: '',
            comp: 'bucket_full',
            writable: false,
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
        })
    }
}
