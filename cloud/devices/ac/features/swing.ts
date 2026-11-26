// Vertical and horizontal swing, as the climate entity's swing modes.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { SWING_H_MODES, SWING_MODES } from '../enums'
import { climateSwing } from '../climate'
import * as T from '../tags'

export function swing(dev: ACDevice, config: DeviceDiscovery) {
    const subMode = dev.caps.racSubMode
    const vertical = !!(subMode & T.RAC_SUBMODE_SWING_V)
    const horizontal = !!(subMode & T.RAC_SUBMODE_SWING_H)

    Object.assign(
        config['components']['climate'],
        climateSwing({
            topicPrefix: '$this/climate-',
            swing: vertical ? SWING_MODES.options : undefined,
            swingH: horizontal ? SWING_H_MODES.options : undefined,
        }),
    )

    if (vertical) {
        dev.addField(config, {
            id: T.SWING_V,
            name: 'swing_mode',
            comp: 'climate',
            read_xform: (raw) => SWING_MODES.map(raw),
            write_xform: (val) => SWING_MODES.unmap(val),
        })
    }

    if (horizontal) {
        dev.addField(config, {
            id: T.SWING_H,
            name: 'swing_horizontal_mode',
            comp: 'climate',
            read_xform: (raw) => SWING_H_MODES.map(raw),
            write_xform: (val) => SWING_H_MODES.unmap(val),
        })
    }
}
