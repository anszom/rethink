// The humidity sensor (0x336): the climate entity's current humidity, and a sensor of its own.
import type ACDevice from '../ac_device'
import type { ComponentInfo, DeviceDiscovery } from '@/cloud/homeassistant'
import { allowExtendedType } from '@/util/casting'
import * as T from '../tags'

export function humidity(dev: ACDevice, config: DeviceDiscovery) {
    // airPolution SENSOR_HUMID_SUPPORT
    if (!dev.caps.has('airPolution', T.AIR_POLUTION_SENSOR_HUMID) || dev.raw_clip_state[T.HUMIDITY] == null) return

    config['components']['humidity'] = allowExtendedType<ComponentInfo, ComponentInfo & Record<string, unknown>>({
        platform: 'sensor',
        unique_id: '$deviceid-humidity',
        state_topic: '$this/humidity',
        name: 'Humidity',
        device_class: 'humidity',
        unit_of_measurement: '%',
        state_class: 'measurement',
    })
    dev.addField(config, {
        id: T.HUMIDITY,
        name: 'current_humidity',
        comp: 'climate',
        state_topic: 'topic',
        writable: false,
        read_callback: (val) => {
            dev.publishProperty('humidity', val)
            return true
        },
    })
}
