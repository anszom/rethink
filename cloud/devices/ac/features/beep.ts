// The beep when a setting changes; off is the "Mute" function.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { addConfigSwitchField } from '../tlv_entities'
import * as T from '../tags'

/** The beep switch on `id`, with the model's values for on and off. */
export function addBeep(dev: ACDevice, config: DeviceDiscovery, id: number, on: number, off: number) {
    addConfigSwitchField(dev, config, id, 'beep', 'Beep', 'mdi:volume-high', on, off)
    dev.describeFeature(config, 'beep', 'The beep when a setting changes. Off is the "Mute" function.')
}

export function beep(dev: ACDevice, config: DeviceDiscovery) {
    // sacSubMode SUPPORT_SOUND_ON_OFF. bellSound.control: 0 = beep on, 1 = muted (as the ThinQ app shows it)
    if (dev.caps.has('sacSubMode', T.SAC_SUBMODE_SOUND_ON_OFF) && dev.raw_clip_state[T.BEEP] != null)
        addBeep(dev, config, T.BEEP, 0, 1)
}
