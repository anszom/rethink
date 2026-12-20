import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { ERRORS, TEMPERATURES, SPINS } from './washer_common'
import { Enum } from '@/util/enum'

// Status codes follow the F_C family. Captures cover 0, 1, 4, 6, 7, 8 and 10.
const STATUS = Enum.of({
    Off: 0,
    Standby: 1,
    Paused: 2,
    Delayed: 3,
    Detecting: 4,
    Washing: 6,
    Rinsing: 7,
    Spinning: 8,
    Drying: 9,
    End: 10,
    'Cool down': 11,
    'Rinse hold': 12,
    Refreshing: [14, 15], // WASH_REFRESHING & REFRESHING,
    // the app shows the first one as a wash state, the second as a sub-state of Completed
    Demo: 16,
    Error: 18,
})

// LG F4WV909PS2A. Same record length as F_C, different course offset.
// Dial positions observed on this model. Keep Cotton+ local to this washer.
const PROGRAMS = Enum.of({
    Cotton: 0x01,
    'Cotton+': 0x04,
    'TurboWash 39': 0x31,
    Mix: 0x07,
    'Easy Care': 0x02,
    'Silent Wash': 0x09,
    'Allergy Care': 0x2d,
    Delicate: 0x20,
    'Hand Wash/Wool': 0x1b,
    'Sports Wear': 0x08,
    'Quick 14': 0x0c,
    Duvet: 0x05,
    'Drum Clean': 0x12,
    'Rinse + Spin': 0x0e,
})

export default class Device extends AABBDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Washer' }),
                components: {
                    power: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-power',
                        state_topic: '$this/power',
                        name: 'Power',
                        icon: 'mdi:washing-machine',
                    },
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATUS.options,
                    },
                    error: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-error',
                        state_topic: '$this/error',
                        name: 'Error',
                        icon: 'mdi:check-circle',
                        device_class: 'problem',
                        entity_category: 'diagnostic',
                    },
                    error_message: {
                        platform: 'sensor',
                        unique_id: '$deviceid-error-message',
                        state_topic: '$this/error_message',
                        name: 'Error message',
                        icon: 'mdi:alert-circle-outline',
                        device_class: 'enum',
                        entity_category: 'diagnostic',
                        options: ERRORS.options,
                    },
                    course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        name: 'Course',
                        icon: 'mdi:pin-outline',
                    },
                    temp: {
                        platform: 'sensor',
                        unique_id: '$deviceid-temp',
                        state_topic: '$this/temp',
                        name: 'Temperature',
                        device_class: 'enum',
                        options: TEMPERATURES.options,
                    },
                    spin: {
                        platform: 'sensor',
                        unique_id: '$deviceid-spin',
                        state_topic: '$this/spin',
                        name: 'Spin',
                        icon: 'mdi:autorenew',
                        device_class: 'enum',
                        options: SPINS.options,
                    },
                    steam: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-steam',
                        state_topic: '$this/steam',
                        name: 'Steam',
                        icon: 'mdi:kettle-steam',
                    },
                    tub_clean_count: {
                        platform: 'sensor',
                        unique_id: '$deviceid-tub_clean_count',
                        state_topic: '$this/tub_clean_count',
                        name: 'Washes since drum clean',
                        icon: 'mdi:washing-machine-alert',
                        entity_category: 'diagnostic',
                    },
                    initial_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-initial_time',
                        state_topic: '$this/initial_time',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        name: 'Initial time',
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        name: 'Remaining time',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('F0ED1121010000001800', 'hex'))
    }

    processAABB(buf: Buffer) {
        // EB carries a single status, EC carries previous and current status.
        // D8 and E2 have different layouts. No verified door-lock indication yet.
        this.processCommonStatus(buf, 0x20, 30, this.processRecord)
    }

    private processRecord(rec: Buffer) {
        if (rec.readUInt16BE(0) !== 28) return
        const status = rec[2]
        // The last program and times can persist with the power off.
        const powered = status !== 0
        this.publishProperty('power', powered ? 'ON' : 'OFF')
        this.publishProperty('status', STATUS.map(status))
        this.publishProperty('error_message', ERRORS.map(rec[8]))
        this.publishProperty('error', rec[8] ? 'ON' : 'OFF')
        // rec[7] is the program, including during spin. rec[12] drops to zero.
        this.publishProperty('course', powered ? PROGRAMS.map(rec[7]) : undefined)
        this.publishProperty('spin', SPINS.map(rec[10]))
        this.publishProperty('temp', TEMPERATURES.map(rec[11]))
        this.publishProperty('remaining_time', powered ? rec[3] * 60 + rec[4] : 0)
        this.publishProperty('initial_time', powered ? rec[5] * 60 + rec[6] : 0)
        this.publishProperty('steam', powered && (rec[16] & 0x80) ? 'ON' : 'OFF')
        this.publishProperty('tub_clean_count', rec[23])
    }
}
