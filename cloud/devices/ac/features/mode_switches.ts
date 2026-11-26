// Settings the unit only accepts in some modes, remembered and re-applied when it gets there: Air
// purify (0x20f) and Energy saving (0x20d).
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { OP_MODES } from '../enums'
import { airPurifyComponent } from '../climate'
import * as T from '../tags'

const { COOL } = OP_MODES

const onOff = {
    write_xform: (val: string) => (val === 'ON' ? 1 : 0),
    read_xform: (raw: number) => (raw ? 'ON' : 'OFF'),
}

export function modeSwitches(dev: ACDevice, config: DeviceDiscovery) {
    const racMode = dev.caps.racMode

    if (racMode & T.RAC_MODE_AIRCLEAN) {
        // Set it any time: not greyed out while off. Re-sent only at power-on.
        dev.modeGate.addField(
            config,
            T.AIRCLEAN,
            'airclean',
            airPurifyComponent(),
            onOff,
            true,
            dev.runningIn('AC on'),
            {
                gateAvailability: false,
                resendOnEdges: true,
            },
        )
        dev.descriptions.add(
            config,
            'airclean',
            'Air purify: the ionizer reduces bacteria and other substances in the air. Set it any time; it is ' +
                'applied while the AC runs.',
        )
    }

    if (racMode & T.RAC_MODE_ENERGY_SAVE) {
        // Can be enabled only when running in the cooling mode
        const coolOnly = dev.runningIn('AC on, in Cooling', [COOL])
        dev.modeGate.addField(
            config,
            T.ENERGY_SAVE,
            'energysave',
            { name: 'Energy saving', icon: 'mdi:flower' },
            onOff,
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
