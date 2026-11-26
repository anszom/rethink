// Air purify (0x20f), the ionizer: settable any time, applied while the AC runs.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { airPurifyComponent } from '../climate'
import { ON_OFF } from '../tlv_entities'
import * as T from '../tags'

export function airclean(dev: ACDevice, config: DeviceDiscovery) {
    if (!dev.caps.has('racMode', T.RAC_MODE_AIRCLEAN)) return

    // Set it any time: not greyed out while off. Re-sent only at power-on, as it is not known
    // whether the unit beeps on each write.
    dev.modeGate.addField(config, T.AIRCLEAN, 'airclean', airPurifyComponent(), ON_OFF, true, dev.runningIn('AC on'), {
        gateAvailability: false,
        resendOnEdges: true,
    })
    dev.descriptions.add(
        config,
        'airclean',
        'Air purify: the ionizer reduces bacteria and other substances in the air. Set it any time; it is ' +
            'applied while the AC runs.',
    )
}
