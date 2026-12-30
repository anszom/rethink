import { type ComponentInfo } from '../homeassistant'
import { allowExtendedType } from '@/util/casting'
import { type TemperatureUnit, unpackStatus } from './fridge_common'
import Dev_2REF12EII_P_2 from './2REF12EII_P_2'

// 2REF11EIISH_2 - LG French door refrigerator, sold as the GF-L570MBL (AU), RTL8711AM modem.
//
// Same 10EB/10EC/10A8 frames, F017 settings and Pure N Fresh modes as 2REF12EII_P_2, except:
// * the status block is 18 bytes
// * Celsius setpoints are fridge 1..7 = 7..1 C, freezer 1..9 = -15..-23 C
// * [10] displayLock: 0=unlocked 1=locked

const STATUS_LEN = 18
const FRIDGE_C = new Map([1, 2, 3, 4, 5, 6, 7].map((raw) => [raw, 8 - raw]))
const FREEZER_C = new Map([1, 2, 3, 4, 5, 6, 7, 8, 9].map((raw) => [raw, -14 - raw]))

// Byte [5] has only ever read 2 and nothing on this fridge shows or changes it, so unlike
// 2REF12EII_P_2 Smart Grid is left out.
const UNSUPPORTED = 'smart_grid'

export default class Device extends Dev_2REF12EII_P_2 {
    protected tables(unit: TemperatureUnit) {
        return unit === 'F' ? super.tables(unit) : { fridge: FRIDGE_C, freezer: FREEZER_C }
    }

    protected components(unit: TemperatureUnit): Record<string, ComponentInfo> {
        const { [UNSUPPORTED]: _, ...base } = super.components(unit)
        return allowExtendedType({
            ...base,
            child_lock: {
                platform: 'binary_sensor',
                icon: 'mdi:lock',
                unique_id: '$deviceid-child_lock',
                state_topic: '$this/child_lock',
                name: 'Child lock',
            },
        })
    }

    processAABB(buf: Buffer) {
        if (this.processCommonStatus(buf, 0x10, STATUS_LEN, this.processStatus)) return
        if (buf[0] === 0x10 && buf[1] === 0xa8) super.processAABB(buf)
    }

    processStatus(curStatus: Buffer) {
        super.processStatus(curStatus)
        this.publishProperty('child_lock', unpackStatus(curStatus).displayLock === 1 ? 'ON' : 'OFF')
    }

    publishProperty(prop: string, value: string | number | undefined) {
        if (prop !== UNSUPPORTED) super.publishProperty(prop, value)
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop !== UNSUPPORTED) super.setProperty(prop, mqttValue)
    }
}
