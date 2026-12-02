// Filter remaining time and lifetime (0x355/0x356) on units with mFilter, which count the remaining time
// down themselves. The others have PrivFilter.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { addOptionalSensorField } from '../tlv_entities'
import * as T from '../tags'

export function mFilter(dev: ACDevice, config: DeviceDiscovery) {
    if (!dev.caps.has('mFilter', T.MFILTER_1 | T.MFILTER_200)) return

    const hours = { device_class: 'duration', unit_of_measurement: 'h' }
    addOptionalSensorField(
        dev,
        config,
        T.FILTER_REMAINING,
        'filterremaining',
        'Filter remaining time',
        'mdi:air-filter',
        hours,
    )
    addOptionalSensorField(dev, config, T.FILTER_LIFE, 'filterlife', 'Filter life time', 'mdi:air-filter', hours)
}
