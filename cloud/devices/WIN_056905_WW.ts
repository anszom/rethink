import ACDevice from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'

/**
 * LG window air conditioners (e.g. LW1823HRSM, LW1022FVSM)
 */
export default class Device extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { tempStep: 0.5 })
    }
}
