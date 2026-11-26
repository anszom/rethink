// The indoor unit's display light (0x21f). Not caps-gated: its polarity and writability differ between
// units, so the model decides whether to add it and which value means "on".
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { addConfigSwitchField } from '../tlv_entities'
import * as T from '../tags'

export function displayLight(dev: ACDevice, config: DeviceDiscovery, on: number, off: number) {
    addConfigSwitchField(
        dev,
        config,
        T.DISPLAY_LIGHT,
        'displaylight',
        'Display light',
        'mdi:lightbulb-outline',
        on,
        off,
    )
    dev.describeFeature(
        config,
        'displaylight',
        'The indoor unit display. Off is the "Light Off" function; a remote button press lights it briefly.',
    )
}
