// Air purify (0x20f), the ionizer: settable any time, applied while the AC runs.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { airPurifyComponent } from '../climate'
import { ON_OFF } from '../tlv_entities'
import * as T from '../tags'

export function airclean(dev: ACDevice, config: DeviceDiscovery) {
    if (!dev.caps.has('racMode', T.RAC_MODE_AIRCLEAN)) return

    // On this revision, replaying even a reported OFF at timer start can cause a chime.
    // Keep an explicit standby request for the next start, without replaying it on later starts.
    const stageOnce =
        dev.meta.modelId === 'RAC_056905_WW' &&
        dev.caps.eepromChecksum === 0x4e28 &&
        dev.caps.raw[T.CAPS_FIRMWARE_VERSION] === 0x690457
    dev.modeGate.addField(config, T.AIRCLEAN, 'airclean', airPurifyComponent(), ON_OFF, true, dev.runningIn('AC on'), {
        gateAvailability: false,
        resendOnEdges: true,
        stageOnce,
    })
    dev.descriptions.add(
        config,
        'airclean',
        'Air purify: the ionizer reduces bacteria and other substances in the air. Set it any time; it is ' +
            'applied while the AC runs.',
    )
}
