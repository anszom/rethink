import ACDevice from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection, type DeviceDiscovery } from '../homeassistant'
import { type Metadata } from '../thinq'
import { addOptionalSensorField } from './ac/tlv_entities'
import * as T from './ac/tags'

/**
 * LG Portable Air Conditioner Models LP1022FVSM, LP1419IVSM
 * ThinQ model POT_056905_WW
 */
export default class Device extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        // the unit reports half degrees, but the published setpoint step and precision stay 1 °C
        super(HA, thinq, meta, { tempStep: 1 }, 'LG Portable AC')
    }

    addFeatures(config: DeviceDiscovery) {
        super.addFeatures(config)

        // Alongside the power meter. The unit starts the count from 0 when switched on and reads 0 while off.
        if (this.caps.accumMode & T.ACCUM_MOMENTARY_INOUTDOOR && this.raw_clip_state[T.ENERGY_RUN] != null) {
            const energy = {
                platform: 'sensor',
                unique_id: '$deviceid-energy_total',
                name: 'Energy',
                device_class: 'energy',
                unit_of_measurement: 'Wh',
                state_class: 'total_increasing',
            }
            config['components']['energy_total'] = energy
            this.addField(config, { id: T.ENERGY_RUN, name: '', comp: 'energy_total', writable: false })
        }

        const hours = { device_class: 'duration', unit_of_measurement: 'h' }
        addOptionalSensorField(
            this,
            config,
            T.FILTER_REMAINING,
            'filterremaining',
            'Filter remaining time',
            'mdi:air-filter',
            hours,
        )
        addOptionalSensorField(this, config, T.FILTER_LIFE, 'filterlife', 'Filter life time', 'mdi:air-filter', hours)
    }
}
