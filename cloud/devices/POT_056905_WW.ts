import ACDevice from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'

/**
 * LG Portable Air Conditioner Models LP1022FVSM, LP1419IVSM
 * ThinQ model POT_056905_WW
 */
export default class Device extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        // the unit reports half degrees, but the published setpoint step and precision stay 1 °C
        super(HA, thinq, meta, { tempStep: 1 }, 'LG Portable AC')
    }
}
