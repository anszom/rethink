import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'
import { STATES_UP, DRY_LEVELS, ECO_HYBRID, ERRORS_UP } from './dryer_common'

// LG heat-pump dryer, matched on modelId "BDH_D30007_US" (thinq2 deviceType 202), sold as DLHC5502V.
//
// Like its matching washer (see FAFXU25006.ts) this model uses the long, length-escaped AABB framing
// rather than the short one the RV13* dryers use. A frame on the wire looks like:
//
//     aa ff 30 0a 00 66 00 00 7e 00 01 00 ec 00 54 <payload> <chk16> bb
//      │  │  │  │  └──┬──┘             │  └──┬──┘
//      │  │  │  │     │                │     └ inner payload length
//      │  │  │  │     │                └ inner frame type
//      │  │  │  │     └ 16-bit total frame length
//      │  │  │  └ envelope type
//      │  │  └ class byte, 0x30 for the dryer (the washer uses 0x20)
//      │  └ 0xFF escape: the real length follows as 16 bits, not in this byte
//      └ AA
//
// AABBDevice.processData hands us buf = the frame minus AA/length and minus the trailing checksum and
// BB, so buf[0] is the class byte and the inner type sits at buf[10] rather than at buf[1]. The
// checksum is 16-bit in this framing, so buf carries one byte past the payload; that is why the
// expected buf lengths below are one more than header + inner length.
//
// Inner types:
//   0xEC  two stacked 42-byte records, previous state at buf[13] and current state at buf[55]
//   0xEB  a single current-state record at buf[13], same field layout, sent in reply to a status query
//   0x85/0x86  not status at all, an ASCII list of deactivated content ids
//   0x00/0x31/0x4d/0x7f/0xc3/0x19/0x72/0xd8  not decoded
//
// Records are 42 bytes here against 72 on the washer and 28/29 on the RV13* dryers, and the fields sit
// at different offsets from all of them, so this cannot be aliased to any existing handler.
//
// Every offset and table entry was confirmed live: real wire traffic captured while the dryer was
// driven by hand at the panel and from the ThinQ app, with rethink bridged to the LG cloud so each
// byte change could be matched against the cloud's own decoded washerDryer state at the same timestamp.

const CLASS_BYTE = 0x30
const ENVELOPE_TYPE = 0x0a
const INNER_TYPE_OFFSET = 10
const INNER_LEN_OFFSET = 11

const RECORD_LEN = 42

const STATUS_FRAME_TYPE = 0xec
const STATUS_INNER_LEN = 2 * RECORD_LEN
const STATUS_RECORD_OFFSET = 13 + RECORD_LEN // skip the "previous state" record
const STATUS_BUF_LEN = 13 + STATUS_INNER_LEN + 1

const SINGLE_STATUS_FRAME_TYPE = 0xeb
const SINGLE_INNER_LEN = RECORD_LEN
const SINGLE_RECORD_OFFSET = 13
const SINGLE_BUF_LEN = 13 + SINGLE_INNER_LEN + 1

// Status query, sent on every connect. LG's own, lifted verbatim from the cloud's traffic while
// bridging, and byte for byte the same query it sends the matching washer. 0xF0ED is the family-wide
// "report your state" request; actuating commands are 0xF0E5, so this only ever reads.
const STATUS_REQUEST = 'F0ED112101000000180411120000'

// Offsets are relative to the start of the 42-byte record.
const DRY_LEVEL_OFFSET = 1
const ECO_HYBRID_OFFSET = 2
const COURSE_OFFSET = 5
const NO_DIGITAL_DIAL_MODELS = new Set(['BDH_VI2105_US'])
// rec[9:11] and rec[11:13] are BIG-endian 16-bit minute counts. Note this is the opposite byte order
// from the matching washer, which is little-endian. Confirmed on 46 and 42 samples respectively.
const REMAIN_TIME_OFFSET = 9
const INITIAL_TIME_OFFSET = 11
const STATE_OFFSET = 13
// rec[15]: error code, located by injecting it into a bridged simulated appliance and reading the
// cloud's error field. The codes follow ERRORS_UP, not this model's modelJSON (see dryer_common).
const ERROR_OFFSET = 15
// rec[17:19], big-endian: energy used so far by the running cycle, in Wh, matching the cloud's
// courseSpendPower on all 46 samples.
const SPENT_POWER_OFFSET = 17
const BUZZER_OFFSET = 19
// rec[20] is the cloud's baseDownloadCourseData, the cycle the appliance has actually loaded, which
// is a different field from rec[5] rather than a copy of it. They agree on most cycles, both reading 7
// while the cloud says NORMAL for each, and part on five seen so far: AI Dry loads SHIRT1EA, Shrinkage
// Relief loads LOWTEMPDRY, Easy Ironing loads AIRDRY, Silent Dry loads ULTRADELICATES and Rainy Days
// loads SPEEDDRY. That is the same dial-position-versus-loaded-cycle split the RV13B6ES has on its
// Downloaded Cycle. rec[5] is what the cloud calls course, so that is what gets published; rec[20] has
// no table here because its values are the loaded sub-cycles rather than anything an owner selects.
// rec[24]: options bitfield, each bit isolated by toggling one control at a time against the cloud.
const OPT1_OFFSET = 24
const OPT1_WRINKLE_CARE = 0x08
const OPT1_DRUM_LIGHT = 0x20
const OPT1_DAMP_DRY_SIGNAL = 0x40
// rec[26]: a second options bitfield.
const OPT2_OFFSET = 26
const OPT2_DETECT_LOAD = 0x04
// Control Lock
const OPT2_CONTROL_LOCK = 0x10
// Condenser clean: set for exactly as long as the state byte in the same record reads 17
// CONDENSER_CLEAN, and clear either side of it, on every cycle that runs one. The cloud names it
// selfCleaning, not anything containing "condenser", which is worth knowing before hunting for it by
// name: rec[26] goes 0x40 to 0x60 as the state becomes CONDENSER_CLEAN with
// selfCleaning:"SELFCLEANING_ON" in the same frame, and back again five minutes later with
// SELFCLEANING_OFF.
const OPT2_CONDENSER_CLEAN = 0x20
// Remote Start, mirroring the cloud's remoteStart. Confirmed by switching it off at the panel on an
// idle machine: rec[26] went 0x44 to 0x04 with nothing else moving and the cloud reporting
// REMOTE_START_OFF.
//
// The appliance re-enables it on its own: starting a cycle by hand, with Remote Start off moments
// earlier, took the byte back to 0x44 as the machine entered DETECTING, cloud REMOTE_START_ON in the
// same frame. There is no way to turn this auto-enable off, so an ON here just means a cycle is
// running or about to.
const OPT2_REMOTE_START = 0x40
// rec[27]: a third flag byte. 0x40 and 0x80 have both been seen and are undecoded.
const OPT3_OFFSET = 27
// Cycle Optimization, which is what both the ThinQ app and the panel call it; LG's cloud files it as
// autoCourseArrange. Toggled from the app in both directions with the bit alone moving in the record
// and the cloud naming it in the same frame. It is on by default, which is why the bit reads 1 in
// almost every record captured.
const OPT3_CYCLE_OPTIMIZATION = 0x01
// Remote Maintain, the setting that keeps the drum tumbling after a cycle ends. Confirmed on four
// transitions across three cycles, each with the cloud naming it in the same second: 0x81 to 0x83 as
// a run reaches DRYING, matched by remoteMaintain:"REMOTE_MAINTAIN_ON", and 0x83 back to 0x81 at
// power-off, matched by REMOTE_MAINTAIN_OFF. This is also what makes a cycle end into state 22 rather
// than 4 END, whether it was started by hand or from the app.
const OPT3_REMOTE_MAINTAIN = 0x02

const STATE_POWEROFF = 0

// State codes. This dryer's wire codes follow its modelJSON enum indices exactly, the same as its
// matching washer and unlike the LG range and microwave. Nine values have been seen live: 0 POWEROFF,
// 1 INITIAL, 3 PAUSE and 7 DRYING from a run driven by hand and from the ThinQ app, and 4 END,
// 8 COOLING, 14 DETECTING and 17 CONDENSER_CLEAN from a complete Towels cycle, all eight against the
// cloud's own state field, plus 22 END_REMOTE_MAINTAIN_ON, which every cycle ends into instead of
// 4 END while remoteMaintain is on, whether started by hand or from the app. The table is the
// dryer-wide STATES_UP.
// Course codes. Ten are dial positions, the other twelve reachable only from the ThinQ app. This
// model's modelJSON carries no course index table, so every code came from selecting that cycle and
// reading the byte. The cloud's 22-entry panelCrsList happens to match this set, but is not the
// catalogue: on the matching washer it is the panel's currently-assigned slots, seen at ten entries
// and then six, so expect this table to be missing cycles.
//
// Names are what the panel calls each cycle, not the cloud identifiers, which disagree on most of
// them and not merely in wording: code 9 is Small Load here but QUICKDRY there, while the panel's own
// Quick Dry is code 23 (BABYWEAR). Publishing the cloud names would tell an owner their dryer was
// running something it is not, so each entry keeps its identifier as a trailing comment instead.
const COURSE = Enum.of({
    Towels: 2, // TOWELS
    Bedding: 4, // BEDDING
    'Perm Press': 5, // EASYCARE
    Normal: 7, // NORMAL
    Activewear: 8, // SPORTWEAR
    'Small Load': 9, // QUICKDRY
    Delicates: 10, // DELICATES
    'Air Dry': 13, // COOLAIR
    'Bedding Refresh': 15, // BEDDINGBRUSH
    'Power Dry': 16, // ALLERGYCARE
    'Heavy Duty': 17, // POWER
    'Condenser Care': 18, // CONDENSERCARE
    'Drum Care': 19, // TUBCLEAN
    'Down Jacket Refresh': 20, // PADDINGREFRESH
    'Timed Dry': 21, // TIMEDRY
    'Outerwear Refresh': 22, // WATERREPELLENT
    'Quick Dry': 23, // BABYWEAR
    'AI Dry': 44, // AI_COURSE
    'Silent Dry': 45, // SILENT
    'Shrinkage Relief': 46, // CLOTHCARE
    'Rainy Days': 50, // RAINYDAY
    'Easy Ironing': 51, // EASYIRON
    // Not a cycle of its own: the appliance is running a cycle pushed to it from the app, and which
    // one is in rec[23] rather than here.
    'Downloaded cycle': 255, // DOWNLOAD
})

const COURSE_NO_DIGITAL_DIAL = Enum.of({
    Towels: 2, // TOWELS
    Bedding: 4, // BEDDING
    'Perm Press': 5, // EASYCARE
    Normal: 7, // NORMAL
    'Small Load': 9, // QUICKDRY
    Delicates: 10, // DELICATES
    'Power Dry': 16, // ALLERGYCARE
    'Heavy Duty': 17, // POWER
    'Condenser Care': 18, // CONDENSERCARE
    'Drum Care': 19, // TUBCLEAN
    'Dry Time': 21, // TIMEDRY
    'AI Dry': 44, // AI_COURSE
    'Silent Dry': 45, // SILENT
    'Shrinkage Relief': 46, // CLOTHCARE
    // Not a cycle of its own: the appliance is running a cycle pushed to it from the app, and which
    // one is in rec[23] rather than here.
    'Downloaded cycle': 255, // DOWNLOAD
})

// rec[23]: which downloaded cycle is loaded, the cloud's downloadCourse, and 0 when none is. It is a
// separate field from the course precisely because rec[5] reads the same 255 sentinel for any of
// them. Two have been pushed to this appliance so far; the app offers more, and an unlisted id
// reports None rather than a guess.
const DOWNLOAD_COURSE_OFFSET = 23

const DOWNLOAD_COURSES: Array<{ name: string; code: number; download: string }> = [
    {
        name: 'Rack Dry', // RACKDRY
        code: 140,
        download: 'f0e5000201ff090b8c0aff0c0c1f011e0034003f000f0070001e',
    },
    {
        name: 'Wrinkle Prevention', // MINIMIZEWRINKLES
        code: 114,
        download: 'f0e5000201ff090b720aff0c071f021e0334003f000f01700000',
    },
]

const DOWNLOAD_COURSES_NO_DIGITAL_DIAL: Array<{ name: string; code: number; download: string }> = [
    {
        name: 'Active Wear',
        code: 129,
        download: 'f0e5000201ff090b810aff0c081f011e0034003f000f00700000',
    },
    {
        name: 'Air Dry',
        code: 147,
        download: 'f0e5000201ff090b930aff0c0d1f001e0034003f000f0070001e',
    },
    {
        name: 'Bedding Refresh',
        code: 127,
        download: 'f0e5000201ff090b7f0aff0c0f1f021e0034003f000f00700000',
    },
    {
        name: 'Down Jacket Refresh',
        code: 149,
        download: 'f0e5000201ff090b950aff0c141f031e0034003f000f00700000',
    },
    {
        name: 'Easy Ironing',
        code: 110,
        download: 'f0e5000201ff090b6e0aff0c331f031e0034003f000f00700000',
    },
    {
        name: 'Outerwear Refresh',
        code: 119,
        download: 'f0e5000201ff090b770aff0c161f031e0034003f000f00700000',
    },
    {
        name: 'Quick Dry',
        code: 101,
        download: 'f0e5000201ff090b650aff0c171f021e0034003f000f00700000',
    },
    {
        name: 'Rack Dry',
        code: 140,
        download: 'f0e5000201ff090b8c0aff0c0c1f011e0034003f000f0070001e',
    },
    {
        name: 'Rainy Days',
        code: 105,
        download: 'f0e5000201ff090b690aff0c0e1f031e0034003f000f00700000',
    },
    {
        name: 'Wrinkle Prevention',
        code: 114,
        download: 'f0e5000201ff090b720aff0c071f021e0334003f000f01700000',
    },
]

const DOWNLOAD_COURSE = new Enum([['None', 0], ...DOWNLOAD_COURSES.map((c): [string, number] => [c.name, c.code])])

const DOWNLOAD_COURSE_NO_DIGITAL_DIAL = new Enum([
    ['None', 0],
    ...DOWNLOAD_COURSES_NO_DIGITAL_DIAL.map((c): [string, number] => [c.name, c.code]),
])

const DOWNLOAD_COURSE_PACKET: Record<string, string> = Object.fromEntries(
    DOWNLOAD_COURSES.map((c) => [c.name, c.download]),
)

const DOWNLOAD_OPTIONS = ['unknown', ...DOWNLOAD_COURSES.map((c) => c.name)]

const COURSE_OPTIONS = ['unknown', ...COURSE.options]

const DOWNLOAD_COURSE_PACKET_NO_DIGITAL_DIAL: Record<string, string> = Object.fromEntries(
    DOWNLOAD_COURSES_NO_DIGITAL_DIAL.map((c) => [c.name, c.download]),
)

const DOWNLOAD_OPTIONS_NO_DIGITAL_DIAL = ['unknown', ...DOWNLOAD_COURSES_NO_DIGITAL_DIAL.map((c) => c.name)]

const COURSE_OPTIONS_NO_DIGITAL_DIAL = ['unknown', ...COURSE_NO_DIGITAL_DIAL.options]

// Dry level (the dryer-wide DRY_LEVELS) and Eco Hybrid were confirmed by stepping the buttons against
// the cloud's dryLevel and ecoHybrid. This model's app labels dry levels 3 and 4 "Iron" and "Cupboard".

// Buzzer volume 0-4, confirmed against the cloud's buzzer. Unlike the RV13B6ES, whose beeper setting
// the cloud never reports, this model publishes it, so the whole scale is cloud-confirmed.
const BUZZER = Enum.of({
    Off: 0,
    '1': 1,
    '2': 2,
    '3': 3,
    '4': 4,
})

export default class Device extends AABBDevice {
    private readonly hasDigitalDial: boolean

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.hasDigitalDial = !NO_DIGITAL_DIAL_MODELS.has(meta.modelId)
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
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATES_UP.options,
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
                        options: ERRORS_UP.options,
                    },
                    ...(this.hasDigitalDial
                        ? {
                              download_course: {
                                  platform: 'sensor',
                                  unique_id: '$deviceid-download_course',
                                  state_topic: '$this/download_course',
                                  name: 'Downloaded cycle',
                                  icon: 'mdi:cloud-download-outline',
                                  device_class: 'enum',
                                  options: DOWNLOAD_COURSE.options,
                                  entity_category: 'diagnostic',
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
                          }
                        : {
                              download_course: {
                                  platform: 'sensor',
                                  unique_id: '$deviceid-download_course',
                                  state_topic: '$this/download_course',
                                  name: 'Downloaded cycle',
                                  icon: 'mdi:cloud-download-outline',
                                  device_class: 'enum',
                                  options: DOWNLOAD_COURSE_NO_DIGITAL_DIAL.options,
                                  entity_category: 'diagnostic',
                              },
                              course: {
                                  platform: 'sensor',
                                  unique_id: '$deviceid-course',
                                  state_topic: '$this/course',
                                  name: 'Course',
                                  icon: 'mdi:pin-outline',
                                  device_class: 'enum',
                                  options: COURSE_NO_DIGITAL_DIAL.options,
                              },
                          }),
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
                        name: 'Initial time estimate',
                        icon: 'mdi:clock-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        entity_category: 'diagnostic',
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
                    dry_level: {
                        platform: 'sensor',
                        unique_id: '$deviceid-dry_level',
                        state_topic: '$this/dry_level',
                        name: 'Dry level',
                        icon: 'mdi:water-percent',
                        device_class: 'enum',
                        options: DRY_LEVELS.options,
                    },
                    eco_hybrid: {
                        platform: 'sensor',
                        unique_id: '$deviceid-eco_hybrid',
                        state_topic: '$this/eco_hybrid',
                        name: 'Eco Hybrid',
                        icon: 'mdi:leaf',
                        device_class: 'enum',
                        options: ECO_HYBRID.options,
                    },
                    ...(this.hasDigitalDial
                        ? {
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
                          }
                        : {
                              buzzer: {
                                  platform: 'binary_sensor',
                                  unique_id: '$deviceid-buzzer',
                                  state_topic: '$this/buzzer',
                                  name: 'Buzzer',
                                  icon: 'mdi:volume-high',
                                  entity_category: 'diagnostic',
                              },
                          }),
                    wrinkle_care: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-wrinkle_care',
                        state_topic: '$this/wrinkle_care',
                        name: 'Wrinkle Care',
                        icon: 'mdi:tshirt-crew-outline',
                    },
                    damp_dry_signal: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-damp_dry_signal',
                        state_topic: '$this/damp_dry_signal',
                        name: 'Damp Dry Signal',
                        icon: 'mdi:water-alert-outline',
                    },
                    detect_load: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-detect_load',
                        state_topic: '$this/detect_load',
                        name: 'Detect load',
                        icon: 'mdi:scale',
                    },
                    cycle_optimization: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-cycle_optimization',
                        state_topic: '$this/cycle_optimization',
                        name: 'Cycle Optimization',
                        icon: 'mdi:auto-fix',
                        entity_category: 'diagnostic',
                    },
                    remote_maintain: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_maintain',
                        state_topic: '$this/remote_maintain',
                        name: 'Remote maintain',
                        icon: 'mdi:cellphone-wireless',
                        entity_category: 'diagnostic',
                    },
                    condenser_clean: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-condenser_clean',
                        state_topic: '$this/condenser_clean',
                        name: 'Condenser clean',
                        icon: 'mdi:air-filter',
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote start',
                        icon: 'mdi:cellphone-wireless',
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
                    control_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-control_lock',
                        state_topic: '$this/control_lock',
                        name: 'Control lock',
                        icon: 'mdi:account-lock',
                    },
                    power_off: {
                        platform: 'button',
                        unique_id: '$deviceid-power_off',
                        command_topic: '$this/power_off/set',
                        payload_press: '',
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
                    power_on: {
                        platform: 'button',
                        unique_id: '$deviceid-power_on',
                        command_topic: '$this/power_on/set',
                        payload_press: '',
                        name: 'Power on',
                        icon: 'mdi:power',
                        availability: [
                            {
                                topic: '$this/power',
                                payload_available: 'OFF',
                                payload_not_available: 'ON',
                            },
                        ],
                    },
                    start: {
                        platform: 'button',
                        unique_id: '$deviceid-start',
                        command_topic: '$this/start/set',
                        payload_press: '',
                        name: 'Start (as dialed)',
                        icon: 'mdi:play',
                        // The bare start verb: runs the cycle currently dialed at the panel, with the panel's settings.
                        // Needs Remote Start armed at the machine (LG's flow: set the cycle, press Remote Start on the
                        // washer, then start remotely). No state in the packet — the machine supplies the cycle.
                        availability: [
                            {
                                topic: '$this/remote_start',
                                payload_available: 'ON',
                                payload_not_available: 'OFF',
                            },
                        ],
                    },
                    pause: {
                        platform: 'button',
                        unique_id: '$deviceid-pause',
                        command_topic: '$this/pause/set',
                        payload_press: '',
                        name: 'Pause',
                        icon: 'mdi:pause-circle-outline',
                    },
                    resume: {
                        platform: 'button',
                        unique_id: '$deviceid-resume',
                        command_topic: '$this/resume/set',
                        payload_press: '',
                        name: 'Resume',
                        icon: 'mdi:play-pause',
                    },
                    ...(this.hasDigitalDial
                        ? {
                              manage_download_cycle: {
                                  platform: 'select',
                                  unique_id: '$deviceid-manage_download_cycle',
                                  command_topic: '$this/manage_download_cycle/set',
                                  state_topic: '$this/manage_download_cycle',
                                  name: 'Manage Download Cycle',
                                  icon: 'mdi:download-box-outline',
                                  options: DOWNLOAD_OPTIONS,
                                  availability: [
                                      {
                                          topic: '$this/power',
                                          payload_available: 'ON',
                                          payload_not_available: 'OFF',
                                      },
                                  ],
                              },
                              start_cycle: {
                                  platform: 'select',
                                  unique_id: '$deviceid-start_cycle',
                                  command_topic: '$this/start_cycle/set',
                                  state_topic: '$this/start_cycle',
                                  options: COURSE_OPTIONS,
                                  name: 'Start cycle',
                                  icon: 'mdi:download-box-outline',
                                  // Picking a cycle fires the config/start command for that
                                  // cycle at its defaults (overrides whatever is on the panel, unlike 'start' above). Requires "Remote Start".
                                  availability: [
                                      {
                                          topic: '$this/remote_start',
                                          payload_available: 'ON',
                                          payload_not_available: 'OFF',
                                      },
                                  ],
                              },
                          }
                        : {
                              manage_download_cycle: {
                                  platform: 'select',
                                  unique_id: '$deviceid-manage_download_cycle',
                                  command_topic: '$this/manage_download_cycle/set',
                                  state_topic: '$this/manage_download_cycle',
                                  name: 'Manage Download Cycle',
                                  icon: 'mdi:play-box-outline',
                                  options: DOWNLOAD_OPTIONS_NO_DIGITAL_DIAL,
                                  availability: [
                                      {
                                          topic: '$this/power',
                                          payload_available: 'ON',
                                          payload_not_available: 'OFF',
                                      },
                                  ],
                              },
                              start_cycle: {
                                  platform: 'select',
                                  unique_id: '$deviceid-start_cycle',
                                  command_topic: '$this/start_cycle/set',
                                  state_topic: '$this/start_cycle',
                                  options: COURSE_OPTIONS_NO_DIGITAL_DIAL,
                                  name: 'Start cycle',
                                  icon: 'mdi:play-box-outline',
                                  // Picking a course fires the config/start command for that
                                  // course at its defaults (overrides whatever is on the panel, unlike 'start' above). Requires "Remote Start".
                                  availability: [
                                      {
                                          topic: '$this/remote_start',
                                          payload_available: 'ON',
                                          payload_not_available: 'OFF',
                                      },
                                  ],
                              },
                          }),
                },
            }),
        )
    }

    // This dryer only volunteers a status frame when something changes, so a driver that never asks
    // stays blank until the next physical interaction, and every reconnect would otherwise leave Home
    // Assistant pinned at unknown. Asking once per connect is what makes the entities survive a
    // restart. LG's own cloud does exactly this.
    start() {
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
    }

    processAABB(buf: Buffer) {
        if (buf.length < 13 || buf[0] !== CLASS_BYTE || buf[1] !== ENVELOPE_TYPE) return

        const innerLen = buf.readUInt16BE(INNER_LEN_OFFSET)
        switch (buf[INNER_TYPE_OFFSET]) {
            case STATUS_FRAME_TYPE:
                if (innerLen !== STATUS_INNER_LEN) return
                return this.processStatus(buf, STATUS_RECORD_OFFSET, STATUS_BUF_LEN)
            case SINGLE_STATUS_FRAME_TYPE:
                if (innerLen !== SINGLE_INNER_LEN) return
                return this.processStatus(buf, SINGLE_RECORD_OFFSET, SINGLE_BUF_LEN)
            // 0x85/0x86 (content id lists) and the rest are not status records and are not decoded.
        }
    }

    private processStatus(buf: Buffer, recordOffset: number, expectedLen: number) {
        if (buf.length !== expectedLen) return // reject header/layout drift
        const rec = buf.subarray(recordOffset, recordOffset + RECORD_LEN)

        const state = rec[STATE_OFFSET]
        const isOff = state === STATE_POWEROFF

        this.publishProperty('power', isOff ? 'OFF' : 'ON')
        this.publishProperty('status', STATES_UP.map(state))
        const error = rec[ERROR_OFFSET]
        this.publishProperty('error_message', ERRORS_UP.map(error)) // publish message before set error state
        this.publishProperty('error', error ? 'ON' : 'OFF')
        if (this.hasDigitalDial) {
            this.publishProperty('course', COURSE.map(rec[COURSE_OFFSET]))
            this.publishProperty('download_course', DOWNLOAD_COURSE.map(rec[DOWNLOAD_COURSE_OFFSET]))
        } else {
            this.publishProperty('course', COURSE_NO_DIGITAL_DIAL.map(rec[COURSE_OFFSET]))
            this.publishProperty('download_course', DOWNLOAD_COURSE_NO_DIGITAL_DIAL.map(rec[DOWNLOAD_COURSE_OFFSET]))
        }
        this.publishProperty('dry_level', DRY_LEVELS.map(rec[DRY_LEVEL_OFFSET]))
        this.publishProperty('eco_hybrid', ECO_HYBRID.map(rec[ECO_HYBRID_OFFSET]))
        if (this.hasDigitalDial) {
            this.publishProperty('buzzer', BUZZER.map(rec[BUZZER_OFFSET]))
        } else {
            this.publishProperty('buzzer', rec[BUZZER_OFFSET] !== 0 ? 'ON' : 'OFF')
        }
        this.publishProperty('remaining_time', isOff ? 0 : rec.readUInt16BE(REMAIN_TIME_OFFSET))
        this.publishProperty('initial_time', isOff ? 0 : rec.readUInt16BE(INITIAL_TIME_OFFSET))
        this.publishProperty('energy', rec.readUInt16BE(SPENT_POWER_OFFSET))

        const opt1 = rec[OPT1_OFFSET]
        this.publishProperty('wrinkle_care', (opt1 & OPT1_WRINKLE_CARE) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('drum_light', (opt1 & OPT1_DRUM_LIGHT) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('damp_dry_signal', (opt1 & OPT1_DAMP_DRY_SIGNAL) !== 0 ? 'ON' : 'OFF')

        const opt2 = rec[OPT2_OFFSET]
        this.publishProperty('detect_load', (opt2 & OPT2_DETECT_LOAD) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('remote_start', (opt2 & OPT2_REMOTE_START) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('condenser_clean', (opt2 & OPT2_CONDENSER_CLEAN) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('control_lock', (opt2 & OPT2_CONTROL_LOCK) !== 0 ? 'ON' : 'OFF')

        const opt3 = rec[OPT3_OFFSET]
        this.publishProperty('remote_maintain', (opt3 & OPT3_REMOTE_MAINTAIN) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('cycle_optimization', (opt3 & OPT3_CYCLE_OPTIMIZATION) !== 0 ? 'ON' : 'OFF')
        // Not published: rec[16], a cycle-phase index that runs the same sequence on every complete
        // cycle and also differs per course while idle, but matches no cloud field and so has no name
        // to publish it under, and the 0x40 and 0x80 bits of rec[27]. There is no door sensor to find: this model's full state dump carries doorLock but
        // no doorClose, where the matching washer's carries both.
    }

    setProperty(prop: string, value: string) {
        if (prop === 'power_on') this.send(Buffer.from('f0e5000201ff010201', 'hex'))
        else if (prop === 'power_off') this.send(Buffer.from('f0e5000201ff010200', 'hex'))
        else if (prop === 'start') this.send(Buffer.from('f0e5000201ff010301', 'hex'))
        else if (prop === 'pause') this.send(Buffer.from('f0e5000201ff010302', 'hex'))
        else if (prop === 'resume') this.send(Buffer.from('f0e5000201ff010303', 'hex'))
        else if (prop === 'manage_download_cycle') {
            let dl = undefined
            if (this.hasDigitalDial) dl = DOWNLOAD_COURSE_PACKET[value]
            else dl = DOWNLOAD_COURSE_PACKET_NO_DIGITAL_DIAL[value]
            if (dl !== undefined) {
                this.send(Buffer.from(dl, 'hex'))
                this.publishProperty('manage_download_cycle', 'unknown')
            }
        } else if (prop === 'start_cycle') {
            let cycle = undefined
            if (this.hasDigitalDial) cycle = COURSE.unmap(value)
            else cycle = COURSE_NO_DIGITAL_DIAL.unmap(value)
            if (cycle !== undefined) {
                this.send(this.buildConfigStart(cycle))
                this.publishProperty('start_cycle', 'unknown')
            }
        }
    }

    // Similar syntax as the counterpart WM4000/F3P2CYUBE
    // f0 e5 00 02 01 ff [command type] [pairs] 03 01
    // Command type: 01 for bare 'start' command, 02 to just define the cycle and go with defaults for the rest, or 08 for the full frame:
    // 0a [cycle, per COURSE/COURSE_NO_DIGITAL_DIAL above]
    // 1f [dry mode, 01 eco, 02 normal, 03 speed]
    // 1e [dry level 01-05]
    // 34 [damp signal 00 or 01, can only be enabled in the app if the 'dry level' is not Damp or Less]
    // 0f [Wrinkle Care 00 or 01]
    // 70 00 00 -- could this be related to 7F [hi] [lo] for delayed start from the sibling WM4000/F3P2CYUBE?  Can't set any delay in the app but maybe there's some internal code reused that sends this anyway.
    // Not all options are available in all combinations though, and that cross-validation is beyond my patience right now...
    private buildConfigStart(course: number): Buffer {
        return Buffer.from([0xf0, 0xe5, 0x00, 0x02, 0x01, 0xff, 0x02, 0x0a, course, 0x03, 0x01])
    }
}
