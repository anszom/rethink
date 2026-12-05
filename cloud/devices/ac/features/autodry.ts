// Auto dry (the manual's Auto Clean+): a read-only status on older units, the user setting with its
// progress and fan speed on units with AIAUTODRY.
import type ACDevice from '../ac_device'
import { tombstone, type DeviceDiscovery } from '@/cloud/homeassistant'
import { AUTODRY_FAN_MODES } from '../enums'
import { addConfigSwitchField, addOptionalSensorField, addSelectField } from '../tlv_entities'
import * as T from '../tags'

export function autodry(dev: ACDevice, config: DeviceDiscovery) {
    const caps = dev.caps
    if (!caps.has('racMode', T.RAC_MODE_AUTODRY)) return

    // AIAUTODRY: AUTODRY is the user setting (0=off, 255=on), not a status
    if (caps.has('racModeExt2', T.RAC_MODE_EXT2_AIAUTODRY)) {
        config['components']['autodry'] = tombstone('binary_sensor')
        addConfigSwitchField(dev, config, T.AUTODRY, 'autodrysetting', 'Auto dry', 'mdi:hair-dryer', 255)

        addOptionalSensorField(
            dev,
            config,
            T.AUTODRY_REMAIN,
            'autodryremain',
            'Auto dry remaining',
            'mdi:hair-dryer-outline',
            { unit_of_measurement: '%', suggested_display_precision: 0 },
        )

        if (caps.autoDryFans.length) {
            const supported = AUTODRY_FAN_MODES.options.filter((opt) =>
                caps.autoDryFans.includes(AUTODRY_FAN_MODES.unmap(opt)!),
            )
            addSelectField(
                dev,
                config,
                T.AUTODRY_FAN,
                'autodryfan',
                'Auto dry fan',
                'mdi:fan',
                supported,
                AUTODRY_FAN_MODES,
            )
        }

        dev.describeFeature(
            config,
            'autodrysetting',
            'Auto Clean+: after Cooling or Dry, dries the inside of the indoor unit for up to 20 minutes to ' +
                'prevent moisture and odours. Can be set with the AC off.',
        )
        dev.describeFeature(config, 'autodryfan', 'Fan speed used while Auto Clean+ dries the indoor unit.')
        return
    }

    const compADry = {
        platform: 'binary_sensor',
        unique_id: '$deviceid-autodry',
        name: 'Auto dry',
        icon: 'mdi:hair-dryer',
        entity_category: 'diagnostic',
    }
    config['components']['autodry'] = compADry
    const compADryRem = {
        platform: 'sensor',
        unique_id: '$deviceid-autodryremain',
        name: 'Auto dry remaining',
        icon: 'mdi:hair-dryer-outline',
        unit_of_measurement: '%',
        suggested_display_precision: 0,
        entity_category: 'diagnostic',
    }
    config['components']['autodryremain'] = compADryRem

    dev.addField(config, {
        id: T.AUTODRY,
        name: '',
        comp: 'autodry',
        writable: false,
        read_xform: (raw) => (raw ? 'ON' : 'OFF'),
    })

    dev.addField(config, {
        id: T.AUTODRY_REMAIN,
        name: '',
        comp: 'autodryremain',
        writable: false,
    })
}
