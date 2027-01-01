import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'
import { STATES, DRY_LEVELS, TEMPERATURES, ERRORS } from './dryer_common'

// LG DLEX4200B electric dryer, matched on modelId "RV13D5JSD_D_US" (ThinQ2 deviceType 202).
// The wire format is the same 29-byte AABB record family used by the RV13B6 dryers:
//   0x30EC  two records, with the current state at buf[32:]
//   0x30EB  one current-state record at buf[3:], normally sent after reconnect
//
// Course, option, timer and phase mappings below were captured from this appliance. The test data
// includes two complete Normal cycles, a full physical dial walk, and isolated option toggles. The
// Downloaded dial position contains a user-selected course and therefore reports that underlying
// course code; with the factory default download installed, it correctly reported Normal (0x03).
//
// The same modelId is also sold as the DLGX4501B gas dryer, which never sends 0xEC/0xEB: it reports
// only 0x72 (heartbeat: 0xC9 running, 0xC8 stopped) and 0xE2 (end-of-cycle summary, same record
// layout as 0xEC but with an [hour][minute] pair at rec[3..4]). 0xE2 is ignored once a live status
// record has been seen, since the electric unit repeats stale values there.

const STATUS_LENGTH = 29

// Family-wide read-only status request. These dryers otherwise report only when something changes.
const STATUS_REQUEST = 'F0ED1121010000001800'

// Frames the gas variant sends instead of status records.
const HEARTBEAT_FRAME = 0x72
const HEARTBEAT_STATE_OFFSET = 3
const HEARTBEAT_RUNNING = 0xc9

const SUMMARY_FRAME = 0xe2
const SUMMARY_LENGTH = 31
const SUMMARY_RECORD_OFFSET = 2
// Offsets relative to SUMMARY_RECORD_OFFSET, matching the live record layout below.
const SUMMARY_TIME_HOUR = 3
const SUMMARY_TIME_MIN = 4
const SUMMARY_CYCLE = 7
const SUMMARY_DRY_LEVEL = 9
const SUMMARY_TEMP = 10
const SUMMARY_TIME_DRY_STEP = 11
const SUMMARY_OPTIONS = 16
const SUMMARY_FLAGS = 17

// Offsets are relative to the record's 0x1b marker.
const PHASE_OFFSET = 1
const TIME_HOUR_OFFSET = 2
const TIME_MIN_OFFSET = 3
const INITIAL_TIME_HOUR_OFFSET = 4
const INITIAL_TIME_MIN_OFFSET = 5
const COURSE_OFFSET = 6
// located by injecting it into a bridged simulated appliance and reading the cloud's error field
const ERROR_OFFSET = 7
const DRY_LEVEL_OFFSET = 8
const TEMP_OFFSET = 9
const TIME_DRY_SETTING_OFFSET = 10
const SIGNAL_OFFSET = 11
const MORE_LESS_TIME_OFFSET = 12
const FLAGS_OFFSET = 15
const OPT2_OFFSET = 16
const LOAD_ITEM_OFFSET = 23

const FLAG_REDUCE_STATIC = 0x02
const FLAG_DAMP_DRY_SIGNAL = 0x08
const FLAG_WRINKLE_CARE = 0x10

const OPT2_ENERGY_SAVER = 0x02
const OPT2_TURBO_STEAM = 0x04

const PHASE_OFF = 0x00
const PHASE_END = 0x04
const PHASE_WRINKLE_CARE = 0x38

// Captured by starting at Normal, walking the physical selector counter-clockwise through every
// position, returning to Normal, then powering off. Time Dry is entered from its panel button.
const COURSE = Enum.of({
    'Heavy Duty': 0x01,
    Towels: 0x02,
    Normal: 0x03,
    'Perm Press': 0x04,
    Delicates: 0x05,
    Bedding: 0x07,
    Antibacterial: 0x08,
    'Small Load': 0x09,
    Sportswear: 0x0b,
    'Speed Dry': 0x10,
    'Air Dry': 0x11,
    'Time Dry': 0x12,
    'Steam Fresh': 0x15,
    'Steam Sanitary': 0x16,
})

// On this panel the captured walk showed High (4) and Off (0). Value 1 is retained from the
// identical sibling record layout so a future Low setting is decoded rather than exposed as unknown.
const SIGNAL = Enum.of({
    Off: 0,
    Low: 1,
    High: 4,
})

export default class Device extends AABBDevice {
    // Set once the live 0xEC/0xEB path is used, which disables 0xE2 (see the header comment).
    private sawStatusRecord = false

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Dryer' }),
                components: {
                    power: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-power',
                        state_topic: '$this/power',
                        name: 'Power',
                        icon: 'mdi:tumble-dryer',
                        device_class: 'running',
                    },
                    power_off: {
                        platform: 'button',
                        unique_id: '$deviceid-power_off',
                        command_topic: '$this/power_off/set',
                        payload_press: 'PRESS',
                        name: 'Power off',
                        icon: 'mdi:power-off',
                        availability: [
                            {
                                topic: '$this/power',
                                payload_available: 'ON',
                                payload_not_available: 'OFF',
                            },
                        ],
                    },
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATES.options,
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
                    dry_completed: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-dry_completed',
                        state_topic: '$this/dry_completed',
                        name: 'Dry completed',
                        icon: 'mdi:check-circle',
                    },
                    course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        name: 'Course',
                        icon: 'mdi:format-list-bulleted',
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
                    dry_level: {
                        platform: 'sensor',
                        unique_id: '$deviceid-dry_level',
                        state_topic: '$this/dry_level',
                        name: 'Dry level',
                        icon: 'mdi:water-percent',
                        device_class: 'enum',
                        options: DRY_LEVELS.options,
                    },
                    temp: {
                        platform: 'sensor',
                        unique_id: '$deviceid-temp',
                        state_topic: '$this/temp',
                        name: 'Temperature',
                        icon: 'mdi:thermometer',
                        device_class: 'enum',
                        options: TEMPERATURES.options,
                    },
                    time_dry_setting: {
                        platform: 'sensor',
                        unique_id: '$deviceid-time_dry_setting',
                        state_topic: '$this/time_dry_setting',
                        name: 'Time Dry setting',
                        icon: 'mdi:timer-cog-outline',
                        unit_of_measurement: 'min',
                        entity_category: 'diagnostic',
                    },
                    more_less_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-more_less_time',
                        state_topic: '$this/more_less_time',
                        name: 'More/Less time',
                        icon: 'mdi:plus-minus-variant',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        entity_category: 'diagnostic',
                    },
                    signal: {
                        platform: 'sensor',
                        unique_id: '$deviceid-signal',
                        state_topic: '$this/signal',
                        name: 'Signal',
                        icon: 'mdi:bell-outline',
                        device_class: 'enum',
                        options: SIGNAL.options,
                        entity_category: 'diagnostic',
                    },
                    reduce_static: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-reduce_static',
                        state_topic: '$this/reduce_static',
                        name: 'Reduce static',
                        icon: 'mdi:flash-off-outline',
                    },
                    damp_dry_signal: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-damp_dry_signal',
                        state_topic: '$this/damp_dry_signal',
                        name: 'Damp Dry Signal',
                        icon: 'mdi:water-alert-outline',
                    },
                    energy_saver: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-energy_saver',
                        state_topic: '$this/energy_saver',
                        name: 'Energy Saver',
                        icon: 'mdi:leaf',
                    },
                    turbo_steam: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-turbo_steam',
                        state_topic: '$this/turbo_steam',
                        name: 'Turbo Steam',
                        icon: 'mdi:kettle-steam',
                    },
                    wrinkle_care: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-wrinkle_care',
                        state_topic: '$this/wrinkle_care',
                        name: 'Wrinkle Care',
                        icon: 'mdi:tshirt-crew-outline',
                    },
                    load_item: {
                        platform: 'sensor',
                        unique_id: '$deviceid-load_item',
                        state_topic: '$this/load_item',
                        name: 'Load items',
                        icon: 'mdi:tshirt-crew-outline',
                        entity_category: 'diagnostic',
                    },
                },
            }),
        )
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'power_off' && mqttValue === 'PRESS') {
            // Captured verbatim from the ThinQ app on a DLEX4200B. AABBDevice adds the
            // AA/length/checksum/BB envelope, producing AA09F0240101009CBB.
            this.send(Buffer.from('F024010100', 'hex'))
        }
    }

    start() {
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
    }

    processAABB(buf: Buffer) {
        if (this.processCommonStatus(buf, 0x30, STATUS_LENGTH, this.processStatus)) return
        if (buf[0] !== 0x30) return

        if (buf[1] === HEARTBEAT_FRAME && buf.length > HEARTBEAT_STATE_OFFSET) {
            this.processHeartbeat(buf)
        } else if (buf[1] === SUMMARY_FRAME && buf.length === SUMMARY_LENGTH && !this.sawStatusRecord) {
            this.processSummary(buf.subarray(SUMMARY_RECORD_OFFSET))
        }
    }

    // 0x72 heartbeat, the only live signal the gas variant sends.
    private processHeartbeat(buf: Buffer) {
        const running = buf[HEARTBEAT_STATE_OFFSET] === HEARTBEAT_RUNNING
        this.publishProperty('power', running ? 'ON' : 'OFF')
        this.publishProperty('status', running ? 'Drying' : 'Off')
        if (running) this.publishProperty('dry_completed', 'OFF')
    }

    // 0xE2 end-of-cycle summary: the settings of the cycle that just finished. Phase is not
    // published — it still reads Drying in the summary while the heartbeat already says Off.
    private processSummary(rec: Buffer) {
        this.publishProperty('course', COURSE.map(rec[SUMMARY_CYCLE]))
        this.publishProperty('initial_time', rec[SUMMARY_TIME_HOUR] * 60 + rec[SUMMARY_TIME_MIN])
        this.publishProperty('remaining_time', 0)
        this.publishProperty('dry_level', DRY_LEVELS.map(rec[SUMMARY_DRY_LEVEL]))
        this.publishProperty('temp', TEMPERATURES.map(rec[SUMMARY_TEMP]))

        const timeDryStep = rec[SUMMARY_TIME_DRY_STEP]
        this.publishProperty('time_dry_setting', timeDryStep ? 10 + timeDryStep * 10 : 0)

        const options = rec[SUMMARY_OPTIONS]
        this.publishProperty('reduce_static', (options & FLAG_REDUCE_STATIC) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('wrinkle_care', (options & FLAG_WRINKLE_CARE) !== 0 ? 'ON' : 'OFF')

        const flags = rec[SUMMARY_FLAGS]
        this.publishProperty('energy_saver', (flags & OPT2_ENERGY_SAVER) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('turbo_steam', (flags & OPT2_TURBO_STEAM) !== 0 ? 'ON' : 'OFF')

        this.publishProperty('dry_completed', 'ON')
    }

    private processStatus(status: Buffer) {
        this.sawStatusRecord = true
        const rec = status.subarray(1)
        if (rec[0] !== 0x1b) return

        const phase = rec[PHASE_OFFSET]
        const isOff = phase === PHASE_OFF
        const isEnd = phase === PHASE_END
        const isWrinkleCare = phase === PHASE_WRINKLE_CARE
        const cycleComplete = isEnd || isWrinkleCare

        this.publishProperty('power', isOff ? 'OFF' : 'ON')
        this.publishProperty('status', STATES.map(phase))
        const error = rec[ERROR_OFFSET]
        this.publishProperty('error_message', ERRORS.map(error)) // publish message before set error state
        this.publishProperty('error', error ? 'ON' : 'OFF')
        this.publishProperty('course', isOff ? undefined : COURSE.map(rec[COURSE_OFFSET]))
        this.publishProperty(
            'remaining_time',
            isOff || cycleComplete ? 0 : rec[TIME_HOUR_OFFSET] * 60 + rec[TIME_MIN_OFFSET],
        )
        this.publishProperty(
            'initial_time',
            isOff || cycleComplete ? 0 : rec[INITIAL_TIME_HOUR_OFFSET] * 60 + rec[INITIAL_TIME_MIN_OFFSET],
        )
        this.publishProperty('dry_level', DRY_LEVELS.map(rec[DRY_LEVEL_OFFSET]))
        this.publishProperty('temp', TEMPERATURES.map(rec[TEMP_OFFSET]))
        this.publishProperty('signal', SIGNAL.map(rec[SIGNAL_OFFSET]))
        this.publishProperty('more_less_time', isOff ? 0 : rec.readInt8(MORE_LESS_TIME_OFFSET))
        this.publishProperty('load_item', rec[LOAD_ITEM_OFFSET])

        // The setting code walks 1..5 for 20, 30, 40, 50 and 60 minutes respectively.
        const timeDryCode = rec[TIME_DRY_SETTING_OFFSET]
        this.publishProperty(
            'time_dry_setting',
            rec[COURSE_OFFSET] === 0x12 && timeDryCode >= 1 && timeDryCode <= 5 ? (timeDryCode + 1) * 10 : 0,
        )

        const flags = rec[FLAGS_OFFSET]
        this.publishProperty('reduce_static', (flags & FLAG_REDUCE_STATIC) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('damp_dry_signal', (flags & FLAG_DAMP_DRY_SIGNAL) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('wrinkle_care', (flags & FLAG_WRINKLE_CARE) !== 0 ? 'ON' : 'OFF')

        const opt2 = rec[OPT2_OFFSET]
        this.publishProperty('energy_saver', (opt2 & OPT2_ENERGY_SAVER) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('turbo_steam', (opt2 & OPT2_TURBO_STEAM) !== 0 ? 'ON' : 'OFF')

        // Keep completion latched through the automatic power-off, matching ThinQ's behavior. A new
        // non-Off state clears it. On a cold decoder start, an Off snapshot initializes it OFF.
        if (cycleComplete) this.publishProperty('dry_completed', 'ON')
        else if (!isOff || !this.publishCache.has('dry_completed')) this.publishProperty('dry_completed', 'OFF')
    }
}
