import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { COURSES, TEMPERATURES, SPINS, RINSES } from './washer_common'
import { Enum } from '@/util/enum'

// LG CV50V6S2EE washer/dryer combo (EU, "Vivace 550 / Slim WD"), RTK_RTL8711am modem, protocolVer 7.
//
// The status record is 32 bytes, sent as 0x20 0xEB in answer to the F0 ED status request and as an
// [old][new] 0x20 0xEC pair on every change. Its first 24 bytes follow F_C__Y___W.A__QEUK's 30-byte
// record, offset for offset; the record is just longer. Every field below was read off this unit one
// panel change at a time.
//
// Not yet confirmed, so not published: s[8] (the error code on the sibling models, always 0 here),
// s[13] (dry level), s[16] (TurboWash/steam option bits), s[17] 0x02 (set from start to End), s[20]
// (soil level), s[21] (steps 1, 6, 7, 8 through a wash), s[23] (0x2c on this unit, the tub clean
// counter on the siblings, but it did not step at the End of a wash), and the start/pause/power
// commands.

const STATUS_LENGTH = 32

// The state codes are the modelJSON's (MonitoringValue.state), the same as the other Titan2 washers.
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
    Refreshing: [14, 15],
    Demo: 16,
    Error: 18,
})

const FLAGS_BYTE = 17
// Set and cleared on the panel, idle, with nothing else moving. Kept while the machine is off.
const FLAG_CHILD_LOCK = 0x80
// Set six seconds after Start, once the door has locked, and cleared two seconds after End.
const FLAG_DOOR_LOCKED = 0x40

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
                        device_class: 'power',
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
                    course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        name: 'Course',
                        icon: 'mdi:pin-outline',
                        device_class: 'enum',
                        options: COURSES.options,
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
                    rinse: {
                        platform: 'sensor',
                        unique_id: '$deviceid-rinse',
                        state_topic: '$this/rinse',
                        name: 'Rinse',
                        icon: 'mdi:water-plus',
                        device_class: 'enum',
                        options: RINSES.options,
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
                    door_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door_lock',
                        state_topic: '$this/door_lock',
                        name: 'Door lock',
                        device_class: 'lock',
                    },
                    energy: {
                        platform: 'sensor',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        name: 'Energy',
                        icon: 'mdi:lightning-bolt',
                        device_class: 'energy',
                        state_class: 'total_increasing',
                        unit_of_measurement: 'Wh',
                    },
                    child_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-child_lock',
                        state_topic: '$this/child_lock',
                        name: 'Child lock',
                        device_class: 'lock',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('F0ED1121010000001800', 'hex'))
    }

    processAABB(buf: Buffer) {
        this.processCommonStatus(buf, 0x20, STATUS_LENGTH, this.processStatus)
    }

    processStatus(s: Buffer) {
        const status = s[2]
        const on = status !== 0

        this.publishProperty('power', on ? 'ON' : 'OFF')
        this.publishProperty('status', STATUS.map(status))
        // Powering off zeroes the settings but leaves both times at their last values, which the
        // panel no longer shows, so nothing is published for them while the machine is off.
        this.publishProperty('course', on ? COURSES.map(s[7]) : undefined)
        this.publishProperty('spin', on ? SPINS.map(s[10]) : undefined)
        this.publishProperty('temp', on ? TEMPERATURES.map(s[11]) : undefined)
        this.publishProperty('rinse', on ? RINSES.map(s[12]) : undefined)
        this.publishProperty('remaining_time', on ? s[3] * 60 + s[4] : undefined)
        this.publishProperty('initial_time', on ? s[5] * 60 + s[6] : undefined)
        // device_class: lock is inverted: OFF = locked
        this.publishProperty('child_lock', s[FLAGS_BYTE] & FLAG_CHILD_LOCK ? 'OFF' : 'ON')
        this.publishProperty('door_lock', s[FLAGS_BYTE] & FLAG_DOOR_LOCKED ? 'OFF' : 'ON')
        // Wh, big-endian. Zero at power-on, it climbs about 30 Wh a minute while the water heats and
        // holds the cycle's total (435 Wh for TurboWash 59 at 60 °C) through End and power-off.
        this.publishProperty('energy', s.readUInt16BE(30))
    }
}
