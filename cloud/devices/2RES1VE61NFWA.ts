import { type TemperatureUnit, unpackStatus } from './fridge_common'
import Base from './2RES1VE600FWC'

// 2RES1VE600FWC plus a Pure N Fresh filter. On 2RES1VE600FWC byte [4] is 0xFF in every frame.

// REPLACE, as confirmed on 2RES1VE61NFWA and as used by 2REF11EII__M2.
const FRESH_AIR_REPLACE = 4

export default class Device extends Base {
    components(unit: TemperatureUnit) {
        return {
            ...super.components(unit),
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
        this.publishProperty('fresh_air_filter_replace', s.freshAirFilter === FRESH_AIR_REPLACE ? 'ON' : 'OFF')
    }
}
