import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { COURSES, TEMPERATURES, SPINS, RINSES, SOIL_LEVELS, DRYING_MODES } from './washer_common'
import { Enum } from '@/util/enum'

// LG CV50V6S2EE washer/dryer combo (EU, "Vivace 550 / Slim WD"), RTK_RTL8711am modem, protocolVer 7.
//
// The status record is 32 bytes, sent as 0x20 0xEB in answer to the F0 ED status request and as an
// [old][new] 0x20 0xEC pair on every change. Its first 24 bytes follow F_C__Y___W.A__QEUK's 30-byte
// record, offset for offset; the record is just longer. Every field below was read off this unit one
// panel change at a time.
//
// All 14 dial positions, every temperature and spin step, Intensive and Dry were checked against the
// shared washer_common tables. The Download Cycle position reports the course it holds (here Drying,
// with the Dry 30 smart course id 0x43 in s[22]).
//
// Not yet confirmed, so not published: s[8] (the error code on the sibling models, always 0 here),
// s[14] (3 after one Delay End press), s[16] (option bits: 0x01 on TurboWash 59 and Speed 14, 0x80
// on the steam courses), s[17] 0x02 (set by Remote Start, but also from a panel start to End), s[20]
// and s[28] (move with course and temperature), s[21] (steps 1, 6, 7, 8 through a wash), s[23] (0x2c on this unit, the tub clean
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
                        platform: 'switch',
                        unique_id: '$deviceid-power',
                        state_topic: '$this/power',
                        command_topic: '$this/power/set',
                        name: '',
                        icon: 'mdi:washing-machine',
                    },
                    start: {
                        platform: 'button',
                        unique_id: '$deviceid-start',
                        command_topic: '$this/start/set',
                        payload_press: '',
                        name: 'Start',
                        icon: 'mdi:play-circle-outline',
                    },
                    pause: {
                        platform: 'button',
                        unique_id: '$deviceid-pause',
                        command_topic: '$this/pause/set',
                        payload_press: '',
                        name: 'Pause',
                        icon: 'mdi:pause-circle-outline',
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
                    soil: {
                        platform: 'sensor',
                        unique_id: '$deviceid-soil',
                        state_topic: '$this/soil',
                        name: 'Soil level',
                        icon: 'mdi:tshirt-crew',
                        device_class: 'enum',
                        options: SOIL_LEVELS.options,
                    },
                    dry: {
                        platform: 'sensor',
                        unique_id: '$deviceid-dry',
                        state_topic: '$this/dry',
                        name: 'Drying',
                        icon: 'mdi:tumble-dryer',
                        device_class: 'enum',
                        options: DRYING_MODES.options,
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
        this.publishProperty('soil', on ? SOIL_LEVELS.map(s[9]) : undefined)
        this.publishProperty('rinse', on ? RINSES.map(s[12]) : undefined)
        this.publishProperty('dry', on ? DRYING_MODES.map(s[13]) : undefined)
        this.publishProperty('remaining_time', on ? s[3] * 60 + s[4] : undefined)
        this.publishProperty('initial_time', on ? s[5] * 60 + s[6] : undefined)
        // device_class: lock is inverted: OFF = locked
        this.publishProperty('child_lock', s[FLAGS_BYTE] & FLAG_CHILD_LOCK ? 'OFF' : 'ON')
        this.publishProperty('door_lock', s[FLAGS_BYTE] & FLAG_DOOR_LOCKED ? 'OFF' : 'ON')
        // Wh, big-endian. Zero at power-on, it climbs about 30 Wh a minute while the water heats and
        // holds the cycle's total (435 Wh for TurboWash 59 at 60 °C) through End and power-off.
        this.publishProperty('energy', s.readUInt16BE(30))
    }

    // Each sent from rethink and acked 20 00 2A/24 00. Power on and off from idle. Start runs whatever
    // the panel is set to, and only while Remote Start is on; with no course selected the machine goes
    // straight to End. Pause works on a running wash. Start does not resume a paused one (20 00 24 ff):
    // the ThinQ app resumes with F0 26 and the panel settings, which worked when replayed for TurboWash
    // 59, but one capture is not enough to build that packet for every course, so it is left out.
    setProperty(prop: string, mqttValue: string) {
        if (prop === 'power') {
            if (mqttValue === 'ON') this.send(Buffer.from('F02A0100', 'hex'))
            else if (mqttValue === 'OFF') this.send(Buffer.from('F024010100', 'hex'))
        }
        if (prop === 'pause') this.send(Buffer.from('F024040100', 'hex'))
        if (prop === 'start') this.send(Buffer.from('F024050100', 'hex'))
    }
}
