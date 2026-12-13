import { Enum } from '@/util/enum'
import Base from './2RES1VE61PFA2'
import { type TemperatureUnit, unpackStatus } from './fridge_common'

// 2RES1VE61PFC2: UK/EU side-by-side two-door with Door-in-Door, Craft Ice, Display Lock, and Pure N Fresh.
// Hardware-verified on clip_hna_v2.9.244 (RTK_RTL8711am):
//   [4]  freshAirFilter: 7 (OK), 4 (Replace)
//   [10] displayLock:    1 (Unlocked), 2 (Locked)
//   [25] craftIce:       0 (Off), 1 (3 balls), 2 (6 balls)
const FRESH_AIR_REPLACE = 4

const CRAFT_ICE_OPTIONS = Enum.of({
    Off: 0,
    '3 balls': 1,
    '6 balls': 2,
})

export default class Device extends Base {
    components(unit: TemperatureUnit) {
        return {
            ...super.components(unit),
            craft_ice_mode: {
                platform: 'select',
                icon: 'mdi:snowflake-variant',
                unique_id: '$deviceid-craft_ice_mode',
                state_topic: '$this/craft_ice_mode',
                command_topic: '$this/craft_ice_mode/set',
                name: 'Craft ice',
                options: CRAFT_ICE_OPTIONS.options,
            },
            display_lock: {
                platform: 'binary_sensor',
                device_class: 'lock',
                entity_category: 'diagnostic',
                unique_id: '$deviceid-display_lock',
                state_topic: '$this/display_lock',
                name: 'Display lock',
            },
            fresh_air_filter_replace: {
                platform: 'binary_sensor',
                device_class: 'problem',
                entity_category: 'diagnostic',
                icon: 'mdi:air-filter',
                unique_id: '$deviceid-fresh_air_filter_replace',
                state_topic: '$this/fresh_air_filter_replace',
                name: 'Fresh air filter health',
            },
        }
    }

    processStatus(curStatus: Buffer) {
        super.processStatus(curStatus)
        const s = unpackStatus(curStatus)
        this.publishProperty('craft_ice_mode', CRAFT_ICE_OPTIONS.map(s.craftIce))
        this.publishProperty('display_lock', s.displayLock === 2 ? 'ON' : 'OFF')
        this.publishProperty('fresh_air_filter_replace', s.freshAirFilter === FRESH_AIR_REPLACE ? 'ON' : 'OFF')
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'craft_ice_mode') {
            const code = CRAFT_ICE_OPTIONS.unmap(mqttValue)
            if (code !== undefined) this.sendSetting({ craftIce: code })
            return
        }
        super.setProperty(prop, mqttValue)
    }
}
