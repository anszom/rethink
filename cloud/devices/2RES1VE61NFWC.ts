import { type TemperatureUnit, unpackStatus } from './fridge_common'
import Base from './2RES1VE600FWC'

// 10A8 <compartment> <0=closed 1=open>, as on 2RES1VE61PFA2.
const DOOR_COMPARTMENTS: Record<number, string> = { 1: 'fridge_door', 2: 'freezer_door' }

export default class Device extends Base {
    components(unit: TemperatureUnit) {
        return {
            ...super.components(unit),
            fridge_door: {
                platform: 'binary_sensor',
                device_class: 'door',
                unique_id: '$deviceid-fridge_door',
                state_topic: '$this/fridge_door',
                name: 'Fridge door',
            },
            freezer_door: {
                platform: 'binary_sensor',
                device_class: 'door',
                unique_id: '$deviceid-freezer_door',
                state_topic: '$this/freezer_door',
                name: 'Freezer door',
            },
        }
    }

    processAABB(buf: Buffer) {
        if (buf.length === 4 && buf[0] === 0x10 && buf[1] === 0xa8) {
            const compartment = DOOR_COMPARTMENTS[buf[2]]
            if (compartment && (buf[3] === 0 || buf[3] === 1)) {
                this.publishProperty(compartment, buf[3] === 1 ? 'ON' : 'OFF')
            }
            return
        }
        super.processAABB(buf)
    }

    processStatus(curStatus: Buffer) {
        super.processStatus(curStatus)
        // An open aggregate cannot identify a side; closed also recovers a missed close event.
        if (unpackStatus(curStatus).anyDoorOpen === 0) {
            for (const compartment of Object.values(DOOR_COMPARTMENTS)) this.publishProperty(compartment, 'OFF')
        }
    }
}
