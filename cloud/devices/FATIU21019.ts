import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'
import { BUZZER, COURSE as F3P3CYK2_COURSE, ERROR, RINSE, SOIL, SPIN, STATUS, TEMP } from './F3P3CYK2_'

// LG WM8980HVA front-load washer, matched on modelId "FATIU21019" (thinq2 deviceType 201).
//
// FAFXU25006's framing, but with a 48-byte record (no 0x0a marker) whose value tables are the WM4200HBA's
// (F3P3CYK2_), plus Spin Only. Delay Wash is big-endian at rec[11], and rec[19] is the error code.
//
// Not decoded: the door (opening it only lights the drum), rec[38] (FAFXU25006's door lock, which never
// moved), the EZDispense bytes (always 0; this model has no dispenser) and the downloaded course id.

const CLASS_BYTE = 0x20
const RECORD_LEN = 48

// The status query LG's cloud sends this washer on connect; 0xF0ED only reads.
const STATUS_REQUEST = 'F0ED112101000000180411120000'

const SOIL_OFFSET = 1
const TEMP_OFFSET = 2
const RINSE_OFFSET = 3
const SPIN_OFFSET = 4
const COURSE_OFFSET = 5
const RESERVE_TIME_OFFSET = 11 // big-endian minutes
const REMAIN_TIME_OFFSET = 14 // little-endian minutes
const INITIAL_TIME_OFFSET = 16 // little-endian minutes
const SPENT_POWER_OFFSET = 18 // courseSpendPower, one byte; it restarts from 0 if the cycle is restarted
const ERROR_OFFSET = 19 // modelJSON error enum index
const STATE_OFFSET = 21
const LOAD_LEVEL_OFFSET = 24 // 0 until the load is weighed
const TUB_CLEAN_COUNT_OFFSET = 28
const BUZZER_OFFSET = 29
const OPT1_OFFSET = 34
const OPT1_COLD_WASH = 0x04
const OPT1_TURBO_WASH = 0x20
const OPT1_PRE_WASH = 0x40
const OPT2_OFFSET = 35
const OPT2_STEAM = 0x10
const OPT3_OFFSET = 37
const OPT3_REMOTE_START = 0x10
const OPT3_CHILD_LOCK = 0x20
const OPT3_DRUM_LIGHT = 0x40
const OPT3_ADD_ITEM = 0x80
const OPT4_OFFSET = 39
const OPT4_DELAY = 0x80
const OPT6_OFFSET = 40
const OPT6_AI_DD = 0x01

const STATE_OFF = 0
const LOAD_LEVEL_UNSET = 0

// Spin Only is Extra Rinse held for 3 seconds, not a dial position.
const COURSE = new Enum<string>([...F3P3CYK2_COURSE.entries, ['Spin Only', 0x4e]])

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
                        device_class: 'running',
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
                        options: COURSE.options,
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        name: 'Remaining time',
                        icon: 'mdi:timer-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    initial_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-initial_time',
                        state_topic: '$this/initial_time',
                        name: 'Initial time',
                        icon: 'mdi:timer-sand',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    energy: {
                        platform: 'sensor',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        name: 'Energy',
                        icon: 'mdi:lightning-bolt',
                        device_class: 'energy',
                        unit_of_measurement: 'Wh',
                        state_class: 'total_increasing',
                    },
                    reserve_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-reserve_time',
                        state_topic: '$this/reserve_time',
                        name: 'Delay Wash time',
                        icon: 'mdi:clock-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    delay_wash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-delay_wash',
                        state_topic: '$this/delay_wash',
                        name: 'Delay Wash',
                        icon: 'mdi:clock-plus-outline',
                    },
                    error_state: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-error_state',
                        state_topic: '$this/error_state',
                        name: 'Error state',
                        icon: 'mdi:alert-circle-outline',
                        device_class: 'problem',
                        entity_category: 'diagnostic',
                    },
                    error_message: {
                        platform: 'sensor',
                        unique_id: '$deviceid-error_message',
                        state_topic: '$this/error_message',
                        name: 'Error message',
                        icon: 'mdi:alert-circle-outline',
                        entity_category: 'diagnostic',
                    },
                    soil: {
                        platform: 'sensor',
                        unique_id: '$deviceid-soil',
                        state_topic: '$this/soil',
                        name: 'Soil level',
                        icon: 'mdi:liquid-spot',
                        device_class: 'enum',
                        options: SOIL.options,
                    },
                    spin: {
                        platform: 'sensor',
                        unique_id: '$deviceid-spin',
                        state_topic: '$this/spin',
                        name: 'Spin',
                        icon: 'mdi:autorenew',
                        device_class: 'enum',
                        options: SPIN.options,
                    },
                    temp: {
                        platform: 'sensor',
                        unique_id: '$deviceid-temp',
                        state_topic: '$this/temp',
                        name: 'Temperature',
                        icon: 'mdi:thermometer',
                        device_class: 'enum',
                        options: TEMP.options,
                    },
                    rinse: {
                        platform: 'sensor',
                        unique_id: '$deviceid-rinse',
                        state_topic: '$this/rinse',
                        name: 'Rinse',
                        icon: 'mdi:water-sync',
                        device_class: 'enum',
                        options: RINSE.options,
                    },
                    load_level: {
                        platform: 'sensor',
                        unique_id: '$deviceid-load_level',
                        state_topic: '$this/load_level',
                        name: 'Load level',
                        icon: 'mdi:weight',
                        state_class: 'measurement',
                        entity_category: 'diagnostic',
                    },
                    tub_clean_count: {
                        platform: 'sensor',
                        unique_id: '$deviceid-tub_clean_count',
                        state_topic: '$this/tub_clean_count',
                        name: 'Washes since drum clean',
                        icon: 'mdi:washing-machine-alert',
                        entity_category: 'diagnostic',
                    },
                    buzzer: {
                        platform: 'sensor',
                        unique_id: '$deviceid-buzzer',
                        state_topic: '$this/buzzer',
                        name: 'Buzzer',
                        icon: 'mdi:volume-high',
                        device_class: 'enum',
                        options: BUZZER.options,
                        entity_category: 'diagnostic',
                    },
                    turbo_wash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-turbo_wash',
                        state_topic: '$this/turbo_wash',
                        name: 'TurboWash',
                        icon: 'mdi:rocket-launch',
                    },
                    pre_wash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-pre_wash',
                        state_topic: '$this/pre_wash',
                        name: 'Pre-wash',
                        icon: 'mdi:water-sync',
                    },
                    cold_wash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-cold_wash',
                        state_topic: '$this/cold_wash',
                        name: 'Cold wash',
                        icon: 'mdi:snowflake',
                    },
                    steam: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-steam',
                        state_topic: '$this/steam',
                        name: 'Steam',
                        icon: 'mdi:kettle-steam',
                    },
                    add_item: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-add_item',
                        state_topic: '$this/add_item',
                        name: 'Add item',
                        icon: 'mdi:tshirt-crew-outline',
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote start',
                        icon: 'mdi:cellphone-wireless',
                        entity_category: 'diagnostic',
                    },
                    child_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-child_lock',
                        state_topic: '$this/child_lock',
                        name: 'Child lock',
                        icon: 'mdi:lock',
                        entity_category: 'diagnostic',
                    },
                    drum_light: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-drum_light',
                        state_topic: '$this/drum_light',
                        name: 'Drum light',
                        icon: 'mdi:lightbulb',
                        entity_category: 'diagnostic',
                    },
                    ai: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-ai',
                        state_topic: '$this/ai',
                        name: 'AI DD',
                        icon: 'mdi:brain',
                        entity_category: 'diagnostic',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
    }

    processAABB(buf: Buffer) {
        this.processEnvelopedStatus(buf, CLASS_BYTE, RECORD_LEN, this.processStatus)
    }

    private processStatus(rec: Buffer) {
        const state = rec[STATE_OFFSET]
        const isOff = state === STATE_OFF

        this.publishProperty('power', isOff ? 'OFF' : 'ON')
        this.publishProperty('status', STATUS.map(state))
        this.publishProperty('course', COURSE.map(rec[COURSE_OFFSET]))
        this.publishProperty('soil', SOIL.map(rec[SOIL_OFFSET]))
        this.publishProperty('spin', SPIN.map(rec[SPIN_OFFSET]))
        this.publishProperty('temp', TEMP.map(rec[TEMP_OFFSET]))
        this.publishProperty('rinse', RINSE.map(rec[RINSE_OFFSET]))
        this.publishProperty('remaining_time', isOff ? 0 : rec.readUInt16LE(REMAIN_TIME_OFFSET))
        this.publishProperty('initial_time', isOff ? 0 : rec.readUInt16LE(INITIAL_TIME_OFFSET))
        this.publishProperty('energy', rec[SPENT_POWER_OFFSET])
        this.publishProperty('reserve_time', rec.readUInt16BE(RESERVE_TIME_OFFSET))
        this.publishProperty('delay_wash', (rec[OPT4_OFFSET] & OPT4_DELAY) !== 0 ? 'ON' : 'OFF')
        this.publishError(rec[ERROR_OFFSET])

        const load = rec[LOAD_LEVEL_OFFSET]
        this.publishProperty('load_level', load === LOAD_LEVEL_UNSET ? undefined : load)
        this.publishProperty('tub_clean_count', rec[TUB_CLEAN_COUNT_OFFSET])
        this.publishProperty('buzzer', BUZZER.map(rec[BUZZER_OFFSET]))

        const opt1 = rec[OPT1_OFFSET]
        this.publishProperty('turbo_wash', (opt1 & OPT1_TURBO_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('pre_wash', (opt1 & OPT1_PRE_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('cold_wash', (opt1 & OPT1_COLD_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('steam', (rec[OPT2_OFFSET] & OPT2_STEAM) !== 0 ? 'ON' : 'OFF')

        const opt3 = rec[OPT3_OFFSET]
        this.publishProperty('add_item', (opt3 & OPT3_ADD_ITEM) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('remote_start', (opt3 & OPT3_REMOTE_START) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('child_lock', (opt3 & OPT3_CHILD_LOCK) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('drum_light', (opt3 & OPT3_DRUM_LIGHT) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('ai', (rec[OPT6_OFFSET] & OPT6_AI_DD) !== 0 ? 'ON' : 'OFF')
    }

    private publishError(code: number) {
        this.publishProperty('error_state', code === 0 ? 'OFF' : 'ON')
        this.publishProperty(
            'error_message',
            code === 0
                ? '-'
                : (ERROR.map(code) ?? `Unknown error (0x${code.toString(16).padStart(2, '0').toUpperCase()})`),
        )
    }
}
