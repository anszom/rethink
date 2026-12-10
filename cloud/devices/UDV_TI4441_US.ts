import { type ComponentInfo, type Tombstone } from '../homeassistant'
import { allowExtendedType } from '@/util/casting'
import RV13D4ASJW_D_US from './RV13D4ASJW_D_US'

// LG DLEX8980V: the DLEX4000W's record and dial codes, kept read-only until its commands are tried on
// this model. rec[7] read 0x09 through a whole Steam Fresh run with no error on the panel or in the
// cloud, so the error entities are withheld as well.
const WITHHELD = [
    'power_off',
    'error',
    'error_message',
    'downloaded_course',
    'start',
    'pause',
    'specialty',
    'target_course',
    'target_temp',
    'target_dry_level',
    'target_time_dry',
    'target_more_less_time',
    'target_wrinkle_care',
    'target_reduce_static',
    'target_energy_saver',
    'start_course',
]

export default class Device extends RV13D4ASJW_D_US {
    protected components(): Record<string, ComponentInfo | Tombstone> {
        const components = super.components()
        for (const key of WITHHELD) delete components[key]
        components.wrinkle_care = allowExtendedType({
            platform: 'binary_sensor',
            unique_id: '$deviceid-wrinkle_care',
            state_topic: '$this/wrinkle_care',
            name: 'Wrinkle Care',
            icon: 'mdi:iron-outline',
        })
        return components
    }
}
