// Power input limiting on 0x20d, Cooling only: the Energy saving switch (powerSave.basic), or on units
// with ACTIVE_ENERGY_CONTROL the power limit in percent, which replaces it.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { ENERGY_LIMITS, OP_MODES } from '../enums'
import { ON_OFF } from '../tlv_entities'
import * as T from '../tags'

const { COOL } = OP_MODES

export function energy(dev: ACDevice, config: DeviceDiscovery) {
    const caps = dev.caps
    const coolOnly = dev.runningIn('AC on, in Cooling', [COOL])

    if (caps.has('racModeExt', T.RAC_MODE_EXT_ACTIVE_ENERGY_CONTROL)) {
        dev.modeGate.addField(
            config,
            T.ENERGY_SAVE,
            'energylimit',
            {
                platform: 'select',
                name: 'Active energy control',
                icon: 'mdi:flash',
                options: ENERGY_LIMITS.options,
            },
            { write_xform: (val) => ENERGY_LIMITS.unmap(val), read_xform: (raw) => ENERGY_LIMITS.map(raw) },
            true,
            coolOnly,
        )
        dev.descriptions.add(
            config,
            'energylimit',
            'Energy Control: limits the power input to 80, 60 or 40 % of the rated input, which also reduces ' +
                'cooling capacity. The choice is re-applied whenever the AC is back in Cooling.',
            coolOnly.text,
        )
    } else if (caps.has('racMode', T.RAC_MODE_ENERGY_SAVE)) {
        dev.modeGate.addField(
            config,
            T.ENERGY_SAVE,
            'energysave',
            { name: 'Energy saving', icon: 'mdi:flower' },
            ON_OFF,
            true,
            coolOnly,
            { resendOnEdges: true },
        )
        dev.descriptions.add(
            config,
            'energysave',
            'Energy saving: reduces the power input, which also reduces cooling capacity. The choice is ' +
                're-applied whenever the AC is back in Cooling.',
            coolOnly.text,
        )
    }
}
