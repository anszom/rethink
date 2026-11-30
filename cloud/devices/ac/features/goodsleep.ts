// GoodSleep (the manual's "Sleep+"). These are stored preferences the unit keeps while switched off;
// they only act while the Sleep timer runs in Cooling. Greyed out while the AC is off, but the stored
// value is always reported.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { addConfigSwitchField } from '../tlv_entities'
import * as T from '../tags'

const SWITCHES: [id: number, name: string, desc: string, description: string][] = [
    [
        T.GOODSLEEP,
        'goodsleep',
        'GoodSleep',
        'Sleep+: while the Sleep timer runs in Cooling, the AC learns and adjusts the temperature and ' +
            'fan speed for sleeping. Nothing changes until a Sleep timer is set.',
    ],
    [T.GOODSLEEP_OP, 'goodsleepop', 'GoodSleep adjusts operation', 'Lets Sleep+ adjust the fan and operation.'],
    [T.GOODSLEEP_TEMP, 'goodsleeptemp', 'GoodSleep adjusts temperature', 'Lets Sleep+ adjust the set temperature.'],
]

export function goodsleep(dev: ACDevice, config: DeviceDiscovery) {
    const has = (tag: number) => dev.raw_clip_state[tag] != null
    // commonFunc GOODSLEEP
    if (!dev.caps.has('commonFunc', T.COMMON_FUNC_GOODSLEEP) || !has(T.GOODSLEEP)) return

    const whileOn = dev.runningIn('AC on')
    for (const [id, name, desc, description] of SWITCHES) {
        if (!has(id)) continue
        addConfigSwitchField(dev, config, id, name, desc, 'mdi:sleep')
        dev.describeFeature(config, name, description, whileOn)
    }
}
