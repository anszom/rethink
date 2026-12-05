import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { Device as Thinq2Device } from '../thinq2/device'
import Base from './F_V8_Y___W.B_2QEUK'

// LG F4X1009NWB front-load washer (EU, RTK_RTL8720cm, appInfo protocolVer 6). Same 39-byte status record
// as F_V8_Y___W.B_2QEUK, but the record arrives in the 0x20 envelope (EB, inner length 0x27), like
// F_V__F___W.B__QEUK. Unacked, the appliance repeats every envelope up to eight times, so it is acked.
export default class Device extends Base {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, true)
    }

    processAABB(buf: Buffer) {
        if (this.processEnvelopedStatus(buf, 0x20, 39, this.processStatus)) return
        super.processAABB(buf)
    }
}
