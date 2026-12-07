import ACDevice from './ac/ac_device'
import { bits } from './ac/caps'
import { FAN_MODES } from './ac/enums'
import * as T from './ac/tags'
import type { ClimateComponent, Connection, DeviceDiscovery } from '../homeassistant'
import type { Metadata } from '../thinq'
import type { Device as Thinq2Device } from '../thinq2/device'

export default class Device extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(
            HA,
            thinq,
            meta,
            {
                tempStep: 1,
                overrideCaps: {
                    // The captured reply lists 2, 4 and 6. The unit also supports auto (8)
                    [T.CAPS_FAN_MODES]: bits(FAN_MODES, 'low', 'medium', 'high', 'auto'),
                },
            },
            'LG Ducted Air Conditioner',
        )
    }

    override addClimateFields(config: DeviceDiscovery) {
        super.addClimateFields(config)
        const climate = config.components.climate as ClimateComponent
        climate.precision = 0.5
    }

    override addFeatures() {
        // The DUCT driver has only been tested with the core climate controls.
    }
}
