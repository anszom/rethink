import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import HADevice from './base'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'
import { STATES, PHASES, DRY_LEVELS, ECO_HYBRID } from './dryer_common'

/*
 * LG RH16_T_KR heat-pump dryer, deviceType 202.
 *
 * This intentionally exposes only the state fields grounded by this exact
 * appliance. Its real AABB traffic uses a 0x30 device byte and the same
 * `00 19` + 25-byte status blocks as RC90U2_WW, one in EB frames and two
 * (previous, current) in EC frames. Offsets below count from the 0x19
 * marker, so each is one more than RC90U2_WW's. Owner traffic captured both state 0 while
 * powered off and state 1 while the appliance was in Initial; those values
 * match this model JSON's MonitoringValue.state table. Other model fields are
 * not exposed until a labelled non-zero transition isolates their offsets.
 */
const DEVICE_TYPE = 0x30
const STATUS_LENGTH = 27
const RECORD_MARKER = 0x19
const STATE_OFFSET = 1
// RH16 uses the same dryer record layout as RC90U2_WW, so the error byte is
// rec[7]. The owner's normal RH16 snapshots all report 0 here; non-zero labels
// come from this model's own MonitoringValue.error table.
const ERROR_OFFSET = 7
// This run isolated rec[10] as MonitoringValue.processState: it changed
// 0 (Detecting) -> 2 (Drying) while the top-level state stayed Running.
const PROCESS_STATE_OFFSET = 10
// Owner-labelled ON→OFF→ON toggles isolated rec[15] bit 0x10: the record
// went 0x01 → 0x11 → 0x01 with that byte the only one to change in either
// direction, while the appliance sat in a reserved run. Bit 0x02 is
// anti-crease and stayed clear throughout, so the two do not collide.
// Bit 0x08 was the earlier mapping and is wrong: it is also set in the
// plain INITIAL and PAUSED captures where the lock was never engaged, so
// it tracks something else and reported the lock as ON while it was off.
const CHILD_LOCK_OFFSET = 15
const CHILD_LOCK_FLAG = 0x10
// remainTime/initialTime (rec[2:4]/rec[4:6]) read equal HH:MM while a run is
// only reserved or just started, and the Time Dry capture's minutes matched
// the user-selected 30 exactly, confirming these are the model's own
// remainTimeHour/Minute and initialTimeHour/Minute fields, in that order.
const REMAIN_HOUR_OFFSET = 2
const REMAIN_MINUTE_OFFSET = 3
const INITIAL_HOUR_OFFSET = 4
const INITIAL_MINUTE_OFFSET = 5
// Single-toggle ON→OFF with course/eco/dry-level/reserve held constant
// isolated rec[15] bit 0x02: ON ...03 99..., OFF ...01 99.... Same byte as
// the child-lock flag; the 0x01 bit tracks a pending reservation.
const ANTI_CREASE_OFFSET = 15
const ANTI_CREASE_FLAG = 0x02
const RESERVATION_FLAG = 0x01
// Owner-labelled remote-control ON→OFF transition isolated rec[16] bit
// 0x01: 0x19→0x18 while the unrelated 0x18 bits remained set.
const REMOTE_START_OFFSET = 16
const REMOTE_START_FLAG = 0x01
// Owner-labelled 19h and 3h reservations isolated rec[11] (remaining hour)
// and rec[13] (set hour): both read 19 on the Energy/Delicate/19h run and 3
// on the Speed/Low/3h run, while the no-reserve baseline reads 0 on both.
// Each hour byte is followed by its own minute byte, matching the model's
// reserveTimeHour/reserveTimeMinute pair and the washer and styler mapping.
// A 14h reservation part way through read 13h56m as rec[11]=13, rec[12]=56,
// so the minutes have to be added or the countdown reads a whole hour short.
const RESERVE_REMAIN_HOUR_OFFSET = 11
const RESERVE_REMAIN_MINUTE_OFFSET = 12
// This-cycle energy counter, 16-bit BE from the record start (single and
// double records share the layout). Rises monotonically through a run and
// freezes at completion; value is Wh x1 (see processAABB).
const ENERGY_OFFSET = 18
// MonitoringValue.downloadedCourseDryer24inchBase: the smart course installed
// on the appliance, by its SmartCourse id. Every captured record reads 119
// (the Super Dry download) whether the dryer is off, idle or running a native
// course, and 113 after Big Size Item was installed.
const DOWNLOADED_COURSE_OFFSET = 24
const STATUS_REQUEST = 'F0ED1121010000001800'
const PAUSE_COMMAND = 'F024040100'
// Owner-labelled ThinQ app power-off, MCP toDevice seq 222.
const POWER_OFF_COMMAND = 'F024010100'
// F026 course-start templates: the exact ThinQ app bytes captured per
// course (MCP toDevice seq in comments). Only the reserve byte (index 8)
// is ever overwritten: it reads back the selected hours on all 20
// reservation captures and 0 on both immediate starts. Every other byte,
// including the dry level (3), eco (4) and anti-crease (11) positions,
// stays exactly as captured unless the course's own model table declares
// the field selectable (see *_WRITABLE below). The Standard template is
// the captured no-reserve base frame, which is also what the app replays
// for Resume.
const COURSE_TEMPLATE: Record<number, string> = {
    1: 'f0260100020000000300000003080000', // seq190 Steam Refresh, reserve 3
    2: 'f0260200020000000300000003000000', // seq150 Towel, reserve 3
    4: 'f0260400030000000400000203000000', // seq156 Bulky Item, reserve 4, anti-crease on
    5: 'f0260503020000000300000003000000', // seq163 Easy Care, dry Standard, reserve 3
    7: 'f0260703020000000000000001000000', // captured no-reserve base = Resume frame
    8: 'f0260800010000000400000003000000', // seq94 Sports Wear, reserve 4
    9: 'f0260900030000000300000203000000', // seq101 Quick Dry, reserve 3, anti-crease on
    11: 'f0260b00020000000300000003000000', // seq107 Wool, reserve 3
    15: 'f0260f00030000000400000003000000', // seq120 Bedding Brush, reserve 4
    16: 'f0261000030000000300000003080000', // seq126 Allergy Care, reserve 3
    18: 'f0261200030000000000000003080000', // seq212 Condenser Care, immediate
    19: 'f0261300030000000300000003080000', // seq218 Tub Clean, reserve 3
    20: 'f0261400030000000300000003000000', // seq196 Padding Refresh, reserve 3
    21: 'f0261500021e00000300000003000000', // seq114 Time Dry 30min, reserve 3
    22: 'f0261600033c00000300000003000000', // seq206 Outdoor Refresh, reserve 3
    23: 'f0261700020000000400000003000000', // seq144 Baby Wear, reserve 4
}
const TEMPLATE_DRY_OFFSET = 3
const TEMPLATE_ECO_OFFSET = 4
const TEMPLATE_RESERVE_OFFSET = 8
const TEMPLATE_AC_OFFSET = 11
const AC_BYTE_ON = 0x02
// Per-course, per-field write whitelists from the model's own Course
// function tables: dry level is selectable only on Standard (all five)
// and Easy Care (Light/Standard); eco only on Standard; anti-crease on
// every course whose model entry declares it (all but Condenser Care and
// Tub Clean). A value outside the whitelist leaves the template byte
// untouched instead of sending a combo the app can never produce.
const DRY_WRITABLE: Record<number, number[]> = { 7: [1, 2, 3, 4, 5], 5: [2, 3] }
const ECO_WRITABLE: Record<number, number[]> = { 7: [1, 2, 3] }
const AC_WRITABLE = [1, 2, 4, 5, 7, 8, 9, 11, 15, 16, 20, 21, 22, 23]
// Model Course function defaults per course: selecting a course resets the
// remembered options to what the app itself shows, so a Start without
// touching the selects replays exactly that.
const COURSE_DEFAULTS: Record<number, { dry: number; eco: number; ac: number }> = {
    1: { dry: 0, eco: 2, ac: 0 },
    2: { dry: 0, eco: 2, ac: 0 },
    4: { dry: 0, eco: 3, ac: 1 },
    5: { dry: 3, eco: 2, ac: 0 },
    7: { dry: 3, eco: 2, ac: 0 },
    8: { dry: 0, eco: 1, ac: 0 },
    9: { dry: 0, eco: 3, ac: 1 },
    11: { dry: 0, eco: 2, ac: 0 },
    15: { dry: 0, eco: 3, ac: 0 },
    16: { dry: 0, eco: 3, ac: 0 },
    18: { dry: 0, eco: 3, ac: 0 },
    19: { dry: 0, eco: 3, ac: 0 },
    20: { dry: 0, eco: 3, ac: 0 },
    21: { dry: 0, eco: 2, ac: 0 },
    22: { dry: 0, eco: 3, ac: 0 },
    23: { dry: 0, eco: 2, ac: 0 },
}
// Download-course install blobs, replayed verbatim. Each was captured live
// from the ThinQ app's own toDevice traffic while the owner downloaded that
// course, same F025 family the washer installs with (f025 0315 header, then
// sub-type 00 on the dryer versus 0e on the washer).
// Only courses with a captured blob are offered; anything else is refused
// rather than derived by pattern. Byte 15 of each blob is the SmartCourse id,
// which is what the state record reports back (rec[21] while it runs,
// rec[24] while installed). Labels follow RC90U2_WW, which uses the same ids.
const DOWNLOAD_COURSE_TEMPLATE: Record<string, string> = {
    // 119 is the model's POWER entry, labelled @WM_WW_DRYER_SMARTCOURSE_SUPER_DRY_W.
    'Super Dry': 'f0250315000264000000000000001177000000000000000000',
    'Minimize Wrinkles': 'f025031500025a000000000200000772000000030000000000',
    'Full Size Load': 'f0250315000364000000000000000774000000050000000000',
    Deodorization: 'f0250315000314000000000000000f6b000000000000000000',
    'Small Load': 'f025031500031e000000000000000e6c000000000000000000',
    'Gym Clothes': 'f025031500013d000000000000000866000000000000000000',
    'Rainy Season': 'f0250315000328000000000000000e69000000000000000000',
    'Economic Dry': 'f025031500017d000000000000000770000000030000000000',
    // The app shows this download course as 촉촉 건조, and the owner
    // confirmed it is the dress-shirts course (model EASYIRON, Easy Iron).
    'Easy Iron': 'f025031500034100000000000000076e000000010000000000',
    'Big Size Item': 'f02503150003af000000000000000471000000000000000000',
}
const DOWNLOAD_COURSE_OPTIONS = Object.keys(DOWNLOAD_COURSE_TEMPLATE)
// Running smart course, rec[21]: live 3h reservations for all ten courses
// reproduced byte 15 of each install body there.
const SMART_COURSE_OFFSET = 21
const DOWNLOAD_COURSE = new Map(
    Object.entries(DOWNLOAD_COURSE_TEMPLATE).map(([name, hex]) => [Buffer.from(hex, 'hex')[15], name]),
)

/*
 * Super Dry and Minimize Wrinkles immediate starts were captured as exact
 * F026 frames. Their execution id, dry level, eco mode, initial time,
 * anti-crease byte and signature line up with these positions in each
 * course's captured F025 install body. The other eight courses use the same
 * model-defined body layout, and their corresponding values were independently
 * confirmed in live reserved status records.
 */
function buildDownloadCourseFrame(name: string, reserveHours: number): Buffer | undefined {
    const installHex = DOWNLOAD_COURSE_TEMPLATE[name]
    if (installHex === undefined) return undefined
    const install = Buffer.from(installHex, 'hex')
    return Buffer.from([
        0xf0,
        0x26,
        install[14], // execution course id
        install[19], // dry level
        install[5], // Eco Hybrid
        install[6], // initial time
        install[7],
        install[8],
        reserveHours,
        install[10],
        install[12],
        install[11], // anti-crease
        0x03,
        install[13],
        install[15], // downloaded-course signature
        0x00,
    ])
}

function buildCourseFrame(
    courseId: number,
    reserveHours: number,
    dry: number,
    eco: number,
    antiCrease: number,
): Buffer | undefined {
    const template = COURSE_TEMPLATE[courseId]
    if (template === undefined) return undefined
    const bytes = Buffer.from(template, 'hex')
    bytes[TEMPLATE_RESERVE_OFFSET] = reserveHours
    if (DRY_WRITABLE[courseId]?.includes(dry)) bytes[TEMPLATE_DRY_OFFSET] = dry
    if (ECO_WRITABLE[courseId]?.includes(eco)) bytes[TEMPLATE_ECO_OFFSET] = eco
    if (AC_WRITABLE.includes(courseId)) bytes[TEMPLATE_AC_OFFSET] = antiCrease === 1 ? AC_BYTE_ON : 0x00
    return bytes
}
// Sixteen course codes isolated from owner-labelled ThinQ app starts with
// matching state records: Standard 07, Sports Wear 08, Quick Dry 09,
// Wool 0B, Bedding Brush 0F, Allergy Care 10, Condenser Care
// 12, Tub Clean 13, Padding Refresh 14, Time Dry 15, Outdoor
// Refresh 16, Baby Wear 17, Steam Refresh 01, Towel 02, Bulky Item 04,
// Easy Care 05. The model's RACKDRY and COOLAIR entries have no captured code
// yet.
//
// HA's MQTT sensor treats the literal payload 'None' as PAYLOAD_NONE and
// forces the state to unknown, so a real reading must never publish that
// string. 'Off' carries code 0, which is what the appliance reports for a
// course that does not offer the setting at all.
const COURSE_OFFSET = 6
const COURSE = Enum.of({
    Off: 0,
    'Steam Refresh': 1,
    Towel: 2,
    'Bulky Item': 4,
    'Easy Care': 5,
    Standard: 7,
    'Sports Wear': 8,
    'Quick Dry': 9,
    Wool: 11,
    'Bedding Brush': 15,
    'Allergy Care': 16,
    'Condenser Care': 18,
    'Tub Clean': 19,
    'Padding Refresh': 20,
    'Time Dry': 21,
    'Outdoor Refresh': 22,
    'Baby Wear': 23,
})
// Rec[8] follows the model's own dryLevel index table (1 DAMP, 2 LESS,
// 3 IRON, 4 CUPBOARD, 5 VERY), the dryer-wide DRY_LEVELS code space. 0 is
// the model default NO_DRYLEVEL, captured live on every course that does not
// offer a dry level.
const DRY_LEVEL_OFFSET = 8
// Rec[9] follows the model's own ecoHybrid index table (1 ECO, 2 NORMAL,
// 3 TURBO), the dryer-wide ECO_HYBRID code space. 0 is what the appliance
// reports on courses that do not expose the setting.
const ECO_HYBRID_OFFSET = 9
// Only courses with a captured start template can be selected. 'Downloaded
// Course' routes Start course to the installed download.
const COURSE_SELECT_OPTIONS = [
    ...COURSE.options.filter((option) => COURSE_TEMPLATE[COURSE.unmap(option) ?? -1] !== undefined),
    'Downloaded Course',
]
// Steam courses (Steam refresh, Steam sterilize, Condenser care, Steam tub
// sterilize) read rec[17] 0x08 while all 17 non-steam captures read 0x00,
// and the same courses carry the 0x08 byte in the start payload tail.
const STEAM_OFFSET = 17
const STEAM_FLAG = 0x08

// This model's MonitoringValue.error codes, labelled like RC90U2_WW's (same
// code space) and the dryer-wide tables for the codes RC90U2_WW lacks. Not
// the shared ERRORS or ERRORS_UP: they number the same errors differently
// (13 is PS there, drain motor here; F1 and AE are 20 and 22 in ERRORS_UP,
// 19 and 21 here), and RC90U2_WW's table lacks 5, 6, 16 and 39.
const ERRORS = Enum.of({
    OK: 0,
    'Temperature sensor error (tE1)': 1,
    'Temperature sensor error (tE2)': 2,
    'Temperature sensor error (tE4)': 4,
    'Temperature sensor error (tE5)': 5,
    'Temperature sensor error (tE6)': 6,
    'Condenser error (CE1)': 7,
    'Drain motor error': 13,
    'Empty water container': 14,
    'Door open': 15,
    'Filter clogged': 16,
    'Filter missing': 17,
    'Unknown error (F1)': 19,
    'Motor error (LE2)': 20,
    'Unknown error (AE)': 21,
    'Motor error (LE1)': 30,
    'Door sensor error (dE4)': 37,
    'Motor error (LE3)': 39,
    'Door lock error (dE2)': 42,
})

export default class Device extends AABBDevice {
    // Staged target_* settings, assembled into one start frame by Start course.
    // HA writes them, and they follow the appliance when its own course or
    // options change (see processStatus). Defaults match the captured
    // no-reserve Standard base frame (dry Normal, eco Normal, no reserve,
    // anti-crease off).
    private selectedCourse = 7
    private reserveHours = 0
    private dryCode = 3
    private ecoCode = 2
    private antiCreaseCode = 0
    // The installed download: the last install sent, until rec[24] reports it.
    private downloadedCourse: string | undefined = undefined
    private useDownloadedCourse = false
    // The cycle the appliance last reported, which Resume continues.
    private current: { course: number; dry: number; eco: number; ac: number } | undefined = undefined
    // The course and options of the cycle the appliance has set up, last time the targets followed it.
    private followed: string | undefined = undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Dryer' }),
                components: {
                    pause: {
                        platform: 'button',
                        unique_id: '$deviceid-pause',
                        command_topic: '$this/pause/set',
                        payload_press: '',
                        name: 'Pause',
                        icon: 'mdi:pause-circle-outline',
                    },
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
                    course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        name: 'Course',
                        icon: 'mdi:pin-outline',
                        device_class: 'enum',
                        options: [...COURSE.options, ...DOWNLOAD_COURSE_OPTIONS],
                    },
                    download_course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-download_course',
                        state_topic: '$this/download_course',
                        name: 'Downloaded course',
                        icon: 'mdi:cloud-download-outline',
                        device_class: 'enum',
                        options: DOWNLOAD_COURSE_OPTIONS,
                        entity_category: 'diagnostic',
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
                    steam: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-steam',
                        state_topic: '$this/steam',
                        name: 'Steam',
                        icon: 'mdi:cloud-outline',
                    },
                    // Only courses with a captured start template are offered.
                    // Start course replays the exact captured app bytes for the
                    // selected course with the chosen reserve/options folded in
                    // wherever the model declares them selectable.
                    target_course: {
                        platform: 'select',
                        unique_id: '$deviceid-target_course',
                        state_topic: '$this/target_course',
                        command_topic: '$this/target_course/set',
                        name: 'Target course',
                        options: COURSE_SELECT_OPTIONS,
                        icon: 'mdi:playlist-edit',
                    },
                    // Only download courses with a captured install blob are
                    // offered. Installing replays the exact captured app bytes.
                    smart_course_select: {
                        platform: 'select',
                        unique_id: '$deviceid-smart_course_select',
                        state_topic: '$this/smart_course_select',
                        command_topic: '$this/smart_course_select/set',
                        name: 'Smart course select',
                        options: DOWNLOAD_COURSE_OPTIONS,
                        icon: 'mdi:playlist-edit',
                    },
                    // HA's number entity has no way to declare a hole, so the
                    // slider still shows 0..19; setProperty is what actually
                    // enforces LG's real 0-or-3..19 range (see below).
                    target_delay: {
                        platform: 'number',
                        unique_id: '$deviceid-target_delay',
                        state_topic: '$this/target_delay',
                        command_topic: '$this/target_delay/set',
                        name: 'Target delay start',
                        device_class: 'duration',
                        unit_of_measurement: 'h',
                        min: 0,
                        max: 19,
                        step: 1,
                        icon: 'mdi:calendar-clock',
                        entity_category: 'config',
                    },
                    target_dry_level: {
                        platform: 'select',
                        unique_id: '$deviceid-target_dry_level',
                        state_topic: '$this/target_dry_level',
                        command_topic: '$this/target_dry_level/set',
                        name: 'Target dry level',
                        options: DRY_LEVELS.options,
                        icon: 'mdi:water-percent',
                        entity_category: 'config',
                    },
                    target_eco_hybrid: {
                        platform: 'select',
                        unique_id: '$deviceid-target_eco_hybrid',
                        state_topic: '$this/target_eco_hybrid',
                        command_topic: '$this/target_eco_hybrid/set',
                        name: 'Target Eco Hybrid',
                        options: ECO_HYBRID.options,
                        icon: 'mdi:leaf',
                        entity_category: 'config',
                    },
                    target_anti_crease: {
                        platform: 'switch',
                        unique_id: '$deviceid-target_anti_crease',
                        state_topic: '$this/target_anti_crease',
                        command_topic: '$this/target_anti_crease/set',
                        name: 'Target Anti crease',
                        icon: 'mdi:iron-outline',
                        entity_category: 'config',
                    },
                    start_course: {
                        platform: 'button',
                        unique_id: '$deviceid-start_course',
                        command_topic: '$this/start_course/set',
                        payload_press: '',
                        name: 'Start course',
                        icon: 'mdi:play-circle-outline',
                    },
                    resume: {
                        platform: 'button',
                        unique_id: '$deviceid-resume',
                        command_topic: '$this/resume/set',
                        payload_press: '',
                        name: 'Resume',
                        icon: 'mdi:play-pause',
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
                    phase: {
                        platform: 'sensor',
                        unique_id: '$deviceid-phase',
                        state_topic: '$this/phase',
                        name: 'Phase',
                        icon: 'mdi:progress-clock',
                        device_class: 'enum',
                        options: PHASES.options,
                    },
                    child_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-child_lock',
                        state_topic: '$this/child_lock',
                        name: 'Child lock',
                        icon: 'mdi:lock-outline',
                        entity_category: 'diagnostic',
                    },
                    anti_crease: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-anti_crease',
                        state_topic: '$this/anti_crease',
                        name: 'Anti crease',
                        icon: 'mdi:iron-outline',
                    },
                    // Same byte as anti_crease, a separate bit (0x01), as on RC90U2_WW.
                    delay: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-delay',
                        state_topic: '$this/delay',
                        name: 'Delay end set',
                        icon: 'mdi:timer-sand',
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote start',
                        icon: 'mdi:cellphone-wireless',
                        entity_category: 'diagnostic',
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
                        icon: 'mdi:clock-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        entity_category: 'diagnostic',
                    },
                    reserve_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-reserve_time',
                        state_topic: '$this/reserve_time',
                        name: 'Delay end',
                        icon: 'mdi:timer-sand',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    energy: {
                        platform: 'sensor',
                        unique_id: '$deviceid-energy',
                        state_topic: '$this/energy',
                        name: 'Energy',
                        device_class: 'energy',
                        unit_of_measurement: 'Wh',
                        state_class: 'total_increasing',
                        icon: 'mdi:lightning-bolt',
                    },
                },
            }),
        )
        this.publishProperty('target_course', COURSE.map(this.selectedCourse))
        this.publishProperty('target_delay', this.reserveHours)
        this.publishProperty('target_dry_level', DRY_LEVELS.map(this.dryCode))
        this.publishProperty('target_eco_hybrid', ECO_HYBRID.map(this.ecoCode))
        this.publishProperty('target_anti_crease', this.antiCreaseCode === 1 ? 'ON' : 'OFF')
    }

    start() {
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'pause') this.send(Buffer.from(PAUSE_COMMAND, 'hex'))
        if (prop === 'power_off') this.send(Buffer.from(POWER_OFF_COMMAND, 'hex'))
        if (prop === 'target_course') {
            if (mqttValue === 'Downloaded Course') {
                this.useDownloadedCourse = true
                this.publishProperty('target_course', mqttValue)
                return
            }
            const id = COURSE.unmap(mqttValue)
            if (id === undefined || COURSE_TEMPLATE[id] === undefined) return
            const def = COURSE_DEFAULTS[id] ?? { dry: 0, eco: 2, ac: 0 }
            this.setTargets(id, def.dry, def.eco, def.ac)
            return
        }
        if (prop === 'smart_course_select') {
            const blob = DOWNLOAD_COURSE_TEMPLATE[mqttValue]
            if (blob === undefined) return
            this.downloadedCourse = mqttValue
            this.useDownloadedCourse = true
            // The next state frame confirms the install in rec[24].
            this.send(Buffer.from(blob, 'hex'))
            this.publishProperty('smart_course_select', mqttValue)
            this.publishProperty('target_course', 'Downloaded Course')
            return
        }
        if (prop === 'target_delay') {
            const hours = Number(mqttValue)
            // LG declares reservation as 0 (start now) or 3..19 hours; 1 and 2
            // are outside the model's own range and have never been captured.
            if (!Number.isInteger(hours) || (hours !== 0 && (hours < 3 || hours > 19))) return
            this.reserveHours = hours
            this.publishProperty('target_delay', hours)
            return
        }
        if (prop === 'target_dry_level') {
            const code = DRY_LEVELS.unmap(mqttValue)
            if (code === undefined) return
            this.dryCode = code
            this.publishProperty('target_dry_level', mqttValue)
            return
        }
        if (prop === 'target_eco_hybrid') {
            const code = ECO_HYBRID.unmap(mqttValue)
            if (code === undefined) return
            this.ecoCode = code
            this.publishProperty('target_eco_hybrid', mqttValue)
            return
        }
        if (prop === 'target_anti_crease') {
            if (mqttValue !== 'OFF' && mqttValue !== 'ON') return
            this.antiCreaseCode = mqttValue === 'ON' ? 1 : 0
            this.publishProperty('target_anti_crease', mqttValue)
            return
        }
        if (prop === 'start_course' && this.useDownloadedCourse) {
            if (this.downloadedCourse === undefined) return
            const frame = buildDownloadCourseFrame(this.downloadedCourse, this.reserveHours)
            if (frame !== undefined) this.send(frame)
            return
        }
        // Resume continues the reported cycle, so it replays the native start
        // frame with the course and options the appliance last reported, not
        // the staged targets. No downloaded-course resume command has been
        // captured, so nothing is sent while a download is running or before
        // the first status frame.
        if (prop === 'resume') {
            const cur = this.current
            if (cur === undefined) return
            const frame = buildCourseFrame(cur.course, 0, cur.dry, cur.eco, cur.ac)
            if (frame !== undefined) this.send(frame)
            return
        }
        if (prop === 'start_course') {
            const frame = buildCourseFrame(
                this.selectedCourse,
                this.reserveHours,
                this.dryCode,
                this.ecoCode,
                this.antiCreaseCode,
            )
            if (frame !== undefined) this.send(frame)
            return
        }
    }

    private setTargets(course: number, dry: number, eco: number, ac: number) {
        this.useDownloadedCourse = false
        this.selectedCourse = course
        this.dryCode = dry
        this.ecoCode = eco
        this.antiCreaseCode = ac
        this.publishProperty('target_course', COURSE.map(course))
        this.publishProperty('target_dry_level', DRY_LEVELS.map(dry))
        this.publishProperty('target_eco_hybrid', ECO_HYBRID.map(eco))
        this.publishProperty('target_anti_crease', ac === 1 ? 'ON' : 'OFF')
    }

    processAABB(buf: Buffer) {
        this.processCommonStatus(buf, DEVICE_TYPE, STATUS_LENGTH, this.processStatus)
    }

    private processStatus(status: Buffer) {
        if (status[1] !== RECORD_MARKER) return // reject layout drift
        // Offsets count from the marker (see the header).
        const rec = status.subarray(1)
        const state = rec[STATE_OFFSET]
        const isActive = state === STATES.unmap('Drying') || state === STATES.unmap('Paused')
        const errorCode = rec[ERROR_OFFSET]
        this.publishProperty('power', state === STATES.unmap('Off') ? 'OFF' : 'ON')
        this.publishProperty('error_message', ERRORS.map(errorCode)) // publish message before set error state
        this.publishProperty('error', errorCode ? 'ON' : 'OFF')
        this.publishProperty('status', STATES.map(state))
        // The sub-phase byte keeps a stale value while idle, so it is only meaningful during a cycle.
        this.publishProperty('phase', isActive ? PHASES.map(rec[PROCESS_STATE_OFFSET]) : undefined)
        this.publishProperty('child_lock', rec[CHILD_LOCK_OFFSET] & CHILD_LOCK_FLAG ? 'ON' : 'OFF')
        this.publishProperty('anti_crease', rec[ANTI_CREASE_OFFSET] & ANTI_CREASE_FLAG ? 'ON' : 'OFF')
        this.publishProperty('delay', rec[ANTI_CREASE_OFFSET] & RESERVATION_FLAG ? 'ON' : 'OFF')
        this.publishProperty('remote_start', rec[REMOTE_START_OFFSET] & REMOTE_START_FLAG ? 'ON' : 'OFF')

        // A running smart course overrides the base course, as on RC90U2_WW.
        const running = DOWNLOAD_COURSE.get(rec[SMART_COURSE_OFFSET])
        const rawCourse = rec[COURSE_OFFSET]
        this.publishProperty('course', running ?? COURSE.map(rawCourse))

        // The installed download is what Start course runs when 'Downloaded Course' is chosen, so
        // Smart course select follows it, whoever installed it (this driver or the LG app). Installing
        // takes effect on the appliance at once, so this select is not a staged target.
        const installed = DOWNLOAD_COURSE.get(rec[DOWNLOADED_COURSE_OFFSET])
        this.publishProperty('download_course', installed)
        if (installed !== undefined) {
            this.downloadedCourse = installed
            this.publishProperty('smart_course_select', installed)
        }
        this.current =
            running === undefined && COURSE_TEMPLATE[rawCourse] !== undefined
                ? {
                      course: rawCourse,
                      dry: rec[DRY_LEVEL_OFFSET],
                      eco: rec[ECO_HYBRID_OFFSET],
                      ac: rec[ANTI_CREASE_OFFSET] & ANTI_CREASE_FLAG ? 1 : 0,
                  }
                : undefined

        // The targets follow the appliance when the cycle it has set up changes. Course and options
        // are reported only while a cycle is set up (Drying or Paused, also while a reservation
        // waits; idle frames read 0) and stay constant through countdowns, phase changes and the
        // energy counter, so only a real change resets what HA staged. Leaving the cycle forgets it,
        // so the next one is followed even with the same settings. The delay is not followed: the
        // record carries only the remaining time, which counts down.
        let setUp: string | undefined = undefined
        if (isActive && running !== undefined) setUp = 'download'
        else if (isActive && this.current !== undefined) setUp = Object.values(this.current).join('/')
        if (setUp !== this.followed) {
            this.followed = setUp
            if (setUp === 'download') {
                this.useDownloadedCourse = true
                this.publishProperty('target_course', 'Downloaded Course')
            } else if (this.current !== undefined && setUp !== undefined) {
                const { course, dry, eco, ac } = this.current
                this.setTargets(course, dry, eco, ac)
            }
        }

        this.publishProperty('dry_level', DRY_LEVELS.map(rec[DRY_LEVEL_OFFSET]))
        this.publishProperty('eco_hybrid', ECO_HYBRID.map(rec[ECO_HYBRID_OFFSET]))
        this.publishProperty('steam', rec[STEAM_OFFSET] & STEAM_FLAG ? 'ON' : 'OFF')
        this.publishProperty('remaining_time', rec[REMAIN_HOUR_OFFSET] * 60 + rec[REMAIN_MINUTE_OFFSET])
        this.publishProperty('initial_time', rec[INITIAL_HOUR_OFFSET] * 60 + rec[INITIAL_MINUTE_OFFSET])
        this.publishProperty('reserve_time', rec[RESERVE_REMAIN_HOUR_OFFSET] * 60 + rec[RESERVE_REMAIN_MINUTE_OFFSET])
        // This-cycle energy, Wh x1. rec[18] (16-bit BE) rises monotonically
        // through a run (04:21 cycle: 14 -> 694, frozen at completion) and
        // matches the ThinQ app's daily 694Wh exactly.
        this.publishProperty('energy', rec.readUInt16BE(ENERGY_OFFSET))
    }
}
