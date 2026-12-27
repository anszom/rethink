import { type ComponentInfo, type Tombstone } from '../homeassistant'
import Base from './F_VB_F___W.B_2QEUK'

// LG washer/dryer combo (deviceType 201): F_VB_F___W.B_2QEUK's status record cut to 32 bytes, which drops the
// detergent and softener dosing bytes. Each entity kept was checked against the panel of a real unit; the unit has
// no TurboWash, EcoHybrid or Steam option, and its error byte has not been seen set.
const STATUS_LENGTH = 32
const WITHHELD = ['detergent', 'softener', 'turbowash', 'eco_hybrid', 'steam', 'error', 'error_message']

export default class Device extends Base {
    protected components(): Record<string, ComponentInfo | Tombstone> {
        const components = super.components()
        for (const name of WITHHELD) delete components[name]
        return components
    }

    processAABB(buf: Buffer) {
        this.processCommonStatus(buf, 0x20, STATUS_LENGTH, this.processStatus)
    }
}
