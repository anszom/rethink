// Power input limiting on 0x20d, Cooling only: the Energy saving switch (powerSave.basic), or on units
// with ACTIVE_ENERGY_CONTROL the power limit in percent, which replaces it. Units with
// AI_PLUS_CONVERTIBLE get AI Plus (on AI_AIR) as one more choice of the limit, as in the ThinQ app.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { ENERGY_LIMITS, OP_MODES } from '../enums'
import { ON_OFF } from '../tlv_entities'
import * as T from '../tags'

const { COOL } = OP_MODES

const AI_PLUS = 'ai plus'

export function energy(dev: ACDevice, config: DeviceDiscovery) {
    const caps = dev.caps
    const coolOnly = dev.runningIn('AC on, in Cooling', [COOL])

    if (caps.has('racModeExt', T.RAC_MODE_EXT_ACTIVE_ENERGY_CONTROL)) {
        // AI Plus is on AI_AIR's tag: on units with the AI Air bits too, it stays the AI Air switch
        const aiPlus = caps.has('wMode', T.WMODE_AI_PLUS_CONVERTIBLE) && !caps.has('wMode', T.WMODE_AI_AIR)
        const aiPlusOn = () => dev.raw_clip_state[T.AI_AIR] === 1
        dev.modeGate.addField(
            config,
            T.ENERGY_SAVE,
            'energylimit',
            {
                platform: 'select',
                name: aiPlus ? 'AI Plus convertible' : 'Active energy control',
                icon: 'mdi:flash',
                options: aiPlus ? ['off', AI_PLUS, ...ENERGY_LIMITS.options.slice(1)] : ENERGY_LIMITS.options,
            },
            {
                // like the ThinQ app, each choice writes one tag and the unit ends the other
                write_xform: (val) => {
                    if (aiPlus && (val === AI_PLUS || (val === 'off' && aiPlusOn()))) {
                        if (dev.modeGate.met(coolOnly))
                            dev.writeField(dev.fields_by_id[T.AI_AIR]!, val === AI_PLUS ? 1 : 0)
                        return null
                    }
                    return ENERGY_LIMITS.unmap(val)
                },
                read_xform: (raw) => (aiPlus && aiPlusOn() ? AI_PLUS : ENERGY_LIMITS.map(raw)),
            },
            // AI Plus is not known to survive a re-send at power-up. Off is not re-sent: the unit comes
            // back with no limit (seen on DualCool), and each re-send beeps
            (val) => val !== AI_PLUS && val !== 'off',
            coolOnly,
        )
        if (aiPlus)
            // no topics of its own: published as energylimit, written by it
            dev.addField(
                config,
                {
                    id: T.AI_AIR,
                    name: 'aiplus',
                    comp: 'energylimit',
                    read_callback: () => {
                        if (dev.raw_clip_state[T.ENERGY_SAVE] !== undefined)
                            dev.processKeyValue(T.ENERGY_SAVE, dev.raw_clip_state[T.ENERGY_SAVE])
                        return false
                    },
                },
                false,
            )
        dev.descriptions.add(
            config,
            'energylimit',
            'Energy Control: limits the power input to 80, 60 or 40 % of the rated input, which also reduces ' +
                'cooling capacity. A limit is re-applied whenever the AC is back in Cooling.' +
                (aiPlus
                    ? ' AI Plus: starting it sets 24 °C and turns the swing and the energy limit off. It is not ' +
                      're-applied.'
                    : ''),
            coolOnly.text,
        )
    } else if (caps.has('racMode', T.RAC_MODE_ENERGY_SAVE)) {
        dev.modeGate.addField(
            config,
            T.ENERGY_SAVE,
            'energysave',
            { name: 'Energy saving', icon: 'mdi:flower' },
            ON_OFF,
            // the unit comes back with it off (seen on DualCool), and each re-send beeps
            (val) => val !== 'OFF',
            coolOnly,
            { resendOnEdges: true },
        )
        dev.descriptions.add(
            config,
            'energysave',
            'Energy saving: reduces the power input, which also reduces cooling capacity. When on, it is ' +
                're-applied whenever the AC is back in Cooling.',
            coolOnly.text,
        )
    }
}
