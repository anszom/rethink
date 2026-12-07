// Vertical and horizontal swing, as the climate entity's swing modes: vane positions where the unit
// advertises them (STEP_*), on/off where it advertises only the swing (SWING_*).
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import type { Enum } from '@/util/enum'
import { SWING_H_MODES, SWING_MODES, SWING_ON_OFF_MODES } from '../enums'
import { climateSwing } from '../climate'
import * as T from '../tags'

export function swing(dev: ACDevice, config: DeviceDiscovery) {
    const caps = dev.caps
    const modes = (step: number, swing: number, positions: Enum<string>): Enum<string> | undefined =>
        caps.has('racSubMode', step) ? positions : caps.has('racSubMode', swing) ? SWING_ON_OFF_MODES : undefined
    const vertical = modes(T.RAC_SUBMODE_STEP_V, T.RAC_SUBMODE_SWING_V, SWING_MODES)
    const horizontal = modes(T.RAC_SUBMODE_STEP_H, T.RAC_SUBMODE_SWING_H, SWING_H_MODES)

    Object.assign(
        config['components']['climate'],
        climateSwing({
            topicPrefix: '$this/climate-',
            swing: vertical?.options,
            swingH: horizontal?.options,
        }),
    )

    if (vertical) {
        dev.addField(config, {
            id: T.SWING_V,
            name: 'swing_mode',
            comp: 'climate',
            read_xform: (raw) => vertical.map(raw),
            write_xform: (val) => vertical.unmap(val),
        })
    }

    if (horizontal) {
        dev.addField(config, {
            id: T.SWING_H,
            name: 'swing_horizontal_mode',
            comp: 'climate',
            read_xform: (raw) => horizontal.map(raw),
            write_xform: (val) => horizontal.unmap(val),
        })
    }
}
