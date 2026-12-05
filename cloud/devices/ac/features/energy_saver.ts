// Energy saver (opMode ENERGY_SAVING), a cooling mode of window units for which HA has no HVAC mode. It
// is published as cool (see the mode field) with preset 'eco'.
import type ACDevice from '../ac_device'
import type { ClimateComponent, DeviceDiscovery } from '@/cloud/homeassistant'
import { OP_MODES } from '../enums'
import * as T from '../tags'

const { COOL, ENERGY_SAVING } = OP_MODES

export function energySaver(dev: ACDevice, config: DeviceDiscovery) {
    if (!dev.caps.modes.includes(ENERGY_SAVING)) return

    const climate = config['components']['climate'] as ClimateComponent
    climate.preset_modes = ['eco']

    // no TLV of its own: published from the mode field, written as a mode
    dev.addField(config, {
        name: 'preset_mode',
        comp: 'climate',
        write_xform: (val) => (val === 'eco' ? ENERGY_SAVING : COOL),
        write_callback: (raw) => {
            if (raw === ENERGY_SAVING) dev.writeMode(ENERGY_SAVING)
            // leaving eco goes back to plain cool; 'none' in any other mode changes nothing
            else if (dev.getModeTLV() === ENERGY_SAVING) dev.writeMode(COOL)
            return false
        },
    })

    // on read_xform, which sees every mode, even those without an HA mode (the read_callback does not)
    const mode = dev.fields_by_id[T.OP_MODE]
    const modeXform = mode.read_xform!
    mode.read_xform = (raw) => {
        dev.publishProperty('climate-preset_mode', dev.getModeTLV() === ENERGY_SAVING ? 'eco' : 'none')
        return modeXform(raw)
    }
}
