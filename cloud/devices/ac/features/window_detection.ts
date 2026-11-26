// Window Open Detection: bit 0 of 0x3c9, the other bits must be kept.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { addConfigSwitchField } from '../tlv_entities'
import * as T from '../tags'

export function windowDetection(dev: ACDevice, config: DeviceDiscovery) {
    // racModeExt WINDOW_DETECTION
    if (!dev.caps.has('racModeExt', T.RAC_MODE_EXT_WINDOW_DETECTION) || dev.raw_clip_state[T.WINDOW_DETECTION] == null)
        return

    addConfigSwitchField(
        dev,
        config,
        T.WINDOW_DETECTION,
        'windowdetection',
        'Window detection',
        'mdi:window-open-variant',
    )
    const def = dev.fields_by_id[T.WINDOW_DETECTION]
    def.write_xform = (val) => (dev.raw_clip_state[T.WINDOW_DETECTION] & ~1) | (val === 'ON' ? 1 : 0)
    def.read_xform = (raw) => (raw & 1 ? 'ON' : 'OFF')
    dev.describeFeature(
        config,
        'windowdetection',
        'Window Open Detection: in Cooling or Heating, a sudden temperature change (an open window) switches ' +
            'the AC to Energy Control (8O/6O/4O on the display) until the window is closed or the mode changes.',
    )
}
