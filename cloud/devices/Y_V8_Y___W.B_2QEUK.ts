import { type ComponentInfo, type Tombstone } from '../homeassistant'
import Y_V8_Y___W_B32QEUK from './Y_V8_Y___W.B32QEUK'

// A complete Cotton cycle on an F2WR709S2W confirmed the inherited telemetry and core
// controls. Pause worked only while Remote Start was armed, and every resume command was
// rejected. The C9 packet observed on physical resume travels in the opposite direction,
// so neither conditional control is exposed.
const WITHHELD = [
    'start',
    'pause',
    'set_delay_end',
    'set_steam',
    'set_prewash',
    'set_turbowash',
    'set_crease_care',
    'set_steam_softener',
    'set_medic_rinse',
]

export default class Device extends Y_V8_Y___W_B32QEUK {
    protected components(): Record<string, ComponentInfo | Tombstone> {
        const components = super.components()
        for (const key of WITHHELD) delete components[key]
        return components
    }
}
