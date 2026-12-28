import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'

// LG WashCombo washer-dryer combo, matched on modelId "FAFXU23001" (thinq2 deviceType 201), sold as
// WM6998HBA ("FX Best HeatPump WD").
//
// This model shares FAFXU25006's long, length-escaped AABB framing (aa ff <class> <envelope> <len16>
// ... <inner type> <inner len> <payload> <chk16> bb), so AABBDevice.processData strips AA/length and
// the trailing BB and the 0xEB/0xEC status records are unwrapped by processEnvelopedStatus — but its
// status records are 51 bytes, not 72, and the option bits sit at different offsets, so this cannot be
// aliased to the sibling washer.
//
// Inner types:
//   0xEC  two stacked 51-byte records, previous state then current state
//   0xEB  a single current-state record, the reply to a status query
//   0x03  a short event frame with innerLen 6: door open/shut while idle, and a power-transition
//         variant (discriminator byte 0x11) that is not a door event
//   0x02  a 148-byte LCD/display buffer frame, not decoded
//
// Every offset below was verified on the user's unit (2026-12-14/15): a complete Wash&Dry cycle, a
// 16-course sweep, and dedicated toggle passes for temperature, spin, soil, rinse, dry on/off and
// delay start, each cross-checked against the modelJSON enum valueMapping indices.

const CLASS_BYTE = 0x20
const ENVELOPE_TYPE = 0x0a
const INNER_TYPE_OFFSET = 10
const INNER_LEN_OFFSET = 11

const RECORD_LEN = 51

// The door does not live in the status record either: opening or shutting it moves nothing in the
// 51 bytes. It is announced in a type-0x03 frame with innerLen 6 whose payload is
// `10 0B 02 0B 10 <value>` (1 = open, 2 = shut). Idle/power-transition frames share this type with
// discriminator 0x11 and other payload values, so both the discriminator and the value are checked.
const DOOR_EVENT_TYPE = 0x03
const DOOR_EVENT_INNER_LEN = 6
const DOOR_EVENT_DISCRIMINATOR = 0x10
const DOOR_EVENT_DISCRIMINATOR_OFFSET = 17
const DOOR_EVENT_OFFSET = 18
const DOOR_OPEN = 1
const DOOR_SHUT = 2

// Status query, same frame the sibling washers use: the appliance is silent while idle, so without
// this nudge HA misses the power-on transition and entities stay pinned at unknown.
const STATUS_REQUEST = 'F0ED112101000000180411120000'

// Offsets are relative to the record's start (rec[0] is 0 here, not a marker byte like the sibling's).
const SOIL_OFFSET = 1 // soilWash
const TEMP_OFFSET = 2 // temp
const RINSE_OFFSET = 3 // rinse
const SPIN_OFFSET = 4 // spin
const COURSE_OFFSET = 5 // course id
const DRY_LEVEL_OFFSET = 6 // dryLevel; 0 = wash only
// Delay wash. Unlike the sibling's little-endian count at rec[12], this model counts delay minutes
// BIG-endian at rec[11:13]: the panel's half-hour steps (60/90/120/150/180) moved only rec[12], and
// the 19 h setting (1140 = 0x0474) showed rec[11]=0x04, rec[12]=116 together at the confirmation step.
const RESERVE_TIME_OFFSET = 11
// rec[13] toggles 0<->1 with the dry on/off control but sits at 0 while a drying phase actually runs
// (the 223 Wh drying record has rec[13]=0 with dry_level Normal), so it is not the enable flag —
// "dry enabled" is derived from dry_level being nonzero.
// rec[14:16] and rec[16:18], little-endian 16-bit minute counts, like the sibling washers (verified
// counting down past 255: 51 -> 256 across a dry toggle, 85 -> 1 over a cycle).
const REMAIN_TIME_OFFSET = 14
const INITIAL_TIME_OFFSET = 16
// rec[18:20], little-endian Wh used so far. It resets at the wash -> dry phase change (249 Wh washed,
// 223 Wh dried in the observed cycle), so it is a per-phase reading, not a cycle total.
const SPENT_POWER_OFFSET = 18
const STATE_OFFSET = 21
const BUZZER_OFFSET = 29 // buzzer, 0-4
// rec[30]/rec[31]: the two EZDispense amounts (the combo's auto detergent/softener dosing).
const EZ_DETERGENT_OFFSET = 30
const EZ_SOFTENER_OFFSET = 31
// Options bitfields. Turbo Wash (0x20) is confirmed here: the modelJSON defaults it ON for the
// courses that carry it, and rec[34]=0x20 was captured exactly on Wash & Dry / Normal and 0x00 on
// courses without it. The other bits follow the sibling FAFXU25006 mapping and are unverified on this
// model so far — they only surface on courses that offer the option.
const OPT1_OFFSET = 34 // bit 0 steam, 0x04 crease care, 0x10 water plus, 0x20 turbo wash, 0x40 pre wash, 0x80 auto soak
const OPT1_TURBO_WASH = 0x20
const OPT1_PRE_WASH = 0x40
const OPT1_AUTO_SOAK = 0x80
const OPT2_OFFSET = 35 // bit 0x10 steam (sibling mapping, unverified here)
const OPT2_STEAM = 0x10
const OPT5_OFFSET = 36 // fresh care, bit 0x40
const OPT5_FRESH_CARE = 0x40
// rec[37]: bit 0x20 child lock, bit 0x40 drum light (sibling mapping, unverified here).
const OPT3_OFFSET = 37
const OPT3_CHILD_LOCK = 0x20
const OPT3_DRUM_LIGHT = 0x40
// rec[38]: door lock, observed 1 while the cycle ran and 0 at End.
const DOOR_LOCK_OFFSET = 38
// rec[39]: observed bitfield. bit 0x80 is the delay-start flag (0x0c -> 0x8c when the delay armed);
// bit 0x40 tracked the extra-rinse toggles (+1/+2 -> 0x4c, back to Normal -> 0x0c) even though the
// rinse level itself also moves rec[3]. The low nibble sits at 0xc on every course tested.
const OPT4_OFFSET = 39
const OPT4_DELAY = 0x80
const OPT4_EXTRA_RINSE = 0x40
const OPT6_OFFSET = 40 // bit 0x04 is Remote Maintain; it went 0x38 -> 0x3c only while a cycle ran
const OPT6_REMOTE_MAINTAIN = 0x04

const STATE_POWEROFF = 0

// State codes: every value on the wire is in LG's state enum for this model, verified live against
// the panel across a Wash&Dry cycle (Initial 1, Spinning 14, Drying 15, Dry cooling 52, End 16) and
// power transitions (PowerOff 0). Codes not yet witnessed keep LG's names.
const STATUS = Enum.of({
    Off: 0,
    Standby: [1, 27], // + FROZEN_PREVENT_INITIAL
    Paused: [2, 28], // + FROZEN_PREVENT_PAUSE
    Detecting: 3,
    Filling: 5,
    'Detergent amount': 6,
    Delayed: 7,
    Soak: 8,
    'Pre-wash': 9,
    Washing: [11, 29], // + FROZEN_PREVENT_RUNNING
    Rinsing: 12,
    'Rinse hold': 13,
    Spinning: 14,
    Drying: 15,
    End: 16,
    Refreshing: 21,
    Error: 23, // ERROR_AUTO_OFF

    // Codes LG's enum carries for this model but which have not been witnessed on the wire yet.
    'Audible diagnosis': 34,
    'Auto DT open pause': 35,
    'Confirm start for control': 36,
    'Clothing recognition': 37,
    'Detergent input': 38,
    'Softener input': 39,
    'Pollution detecting': 40,
    'Tub cleaning': 41,
    'End remote maintain on': 42,
    Steam: 43,
    'Laundry care': 47,
    'EZDispense cleaning': 48,
    'Dry cooling': 52,
})

// Course codes, all 16 observed by sweeping the panel dial on the user's unit; the ids match the
// courseValue names in the modelJSON Course table (WASHDRY = Wash & Dry etc.). The panel offers more
// names than this — expect the table to be incomplete until the rest are swept.
const COURSE = Enum.of({
    Allergiene: 5, // ALLERGYCARE
    Bedding: 13,
    Delicates: 22, // DELICATES
    'Dry Only': 26, // DRYONLY
    'Heavy Duty': 35, // HEAVYDUTY
    Jeans: 38, // JEAN
    Normal: 46, // NORMAL
    'Perm. Press': 48, // PERM_PRESS
    'Quick Wash': 74, // SPEEDWASH
    Towels: 84, // TOWELS
    'Tub Clean': 85, // TUB_CLEAN
    'Wash & Dry': 88, // WASHDRY
    'AI Wash': 114, // AI_COURSE
    'AI Wash & Dry': 166, // AI_WASHDRY
    'Delicates Dry': 167, // DELICATES_DRY
    'Perm. Press Dry': 168, // PERM_PRESS_DRY
})

// Soil level, stepped against the modelJSON soilWash enum.
const SOIL = Enum.of({
    Light: 1,
    'Light/Normal': 2,
    Normal: 3,
    'Normal/Heavy': 4,
    Heavy: 5,
})

// Spin, stepped against the modelJSON spin enum. Drain only only appears on courses that offer it
// (Towels on the user's unit).
const SPIN = Enum.of({
    'Drain only': 12,
    Low: 13,
    Medium: 14,
    High: 15,
    'Extra High': 16,
})

// Temperature, stepped against the modelJSON temp enum (FL27_* names). Extra hot adds 35 min to the
// Wash & Dry cycle, so these are real settings, not display artifacts.
const TEMP = Enum.of({
    'Tap Cold': 13,
    Cold: 14,
    'Eco Warm': 15,
    Warm: 16,
    'Warm Rinse': 17,
    Hot: 18,
    'Extra Hot': 19,
})

// Rinse level, stepped +1/+2 against the modelJSON rinse enum (each step added exactly 10 min).
const RINSE = Enum.of({
    Normal: 14,
    Plus: 15,
    'Plus 2': 16,
    'Plus 3': 17,
})

// Dry level: only None and Normal were witnessed (the dry on/off control toggles rec[6] 0<->3 with
// the enable flag at rec[13]); the rest come from the modelJSON dryLevel enum.
const DRY_LEVEL = Enum.of({
    None: 0,
    Normal: 3,
    Very: 4,
    '30 min': 11,
    '60 min': 12,
    '90 min': 13,
    '120 min': 14,
    '150 min': 15,
    Energy: 16,
    Damp: 18,
})

// LG's own enum for both EZDispense dispensers.
const EZ_DISPENSE = Enum.of({
    Off: 0,
    Less: 1,
    Normal: 2,
    More: 3,
})

const BUZZER = Enum.of({
    Off: 0,
    '1': 1,
    '2': 2,
    '3': 3,
    '4': 4,
})

export default class Device extends AABBDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG WashCombo' }),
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
                    door: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                        device_class: 'door',
                    },
                    door_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door_lock',
                        state_topic: '$this/door_lock',
                        name: 'Door lock',
                        icon: 'mdi:lock', // NOT device_class 'lock', that class is inverted (on = unlocked)
                        entity_category: 'diagnostic',
                    },
                    dry_enabled: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-dry_enabled',
                        state_topic: '$this/dry_enabled',
                        name: 'Dry enabled',
                        icon: 'mdi:tumble-dryer',
                    },
                    dry_level: {
                        platform: 'sensor',
                        unique_id: '$deviceid-dry_level',
                        state_topic: '$this/dry_level',
                        name: 'Dry level',
                        icon: 'mdi:tumble-dryer',
                        device_class: 'enum',
                        options: DRY_LEVEL.options,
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
                    auto_soak: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-auto_soak',
                        state_topic: '$this/auto_soak',
                        name: 'Auto soak',
                        icon: 'mdi:water-outline',
                    },
                    steam: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-steam',
                        state_topic: '$this/steam',
                        name: 'Steam',
                        icon: 'mdi:kettle-steam',
                    },
                    fresh_care: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-fresh_care',
                        state_topic: '$this/fresh_care',
                        name: 'FreshCare',
                        icon: 'mdi:air-filter',
                    },
                    extra_rinse: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-extra_rinse',
                        state_topic: '$this/extra_rinse',
                        name: 'Extra rinse',
                        icon: 'mdi:water-sync',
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
                    remote_maintain: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_maintain',
                        state_topic: '$this/remote_maintain',
                        name: 'Remote maintain',
                        icon: 'mdi:cellphone-wireless',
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
                    ez_dispense_detergent: {
                        platform: 'sensor',
                        unique_id: '$deviceid-ez_dispense_detergent',
                        state_topic: '$this/ez_dispense_detergent',
                        name: 'EZDispense detergent',
                        icon: 'mdi:cup-water',
                        device_class: 'enum',
                        options: EZ_DISPENSE.options,
                    },
                    ez_dispense_softener: {
                        platform: 'sensor',
                        unique_id: '$deviceid-ez_dispense_softener',
                        state_topic: '$this/ez_dispense_softener',
                        name: 'EZDispense softener',
                        icon: 'mdi:cup-water',
                        device_class: 'enum',
                        options: EZ_DISPENSE.options,
                    },
                },
            }),
        )
    }

    // The appliance pushes status only in bursts and is silent while idle, so asking once per connect
    // is what makes the entities survive a restart rather than staying pinned at unknown — same as the
    // sibling washers, and what LG's own cloud does.
    start() {
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
    }

    processAABB(buf: Buffer) {
        if (this.processEnvelopedStatus(buf, CLASS_BYTE, RECORD_LEN, this.processStatus)) return
        if (buf.length < 13 || buf[0] !== CLASS_BYTE || buf[1] !== ENVELOPE_TYPE) return

        // Door events are type 0x03 with innerLen 6; the 148-byte type-0x02 display buffer and the
        // power-transition variant of the door frame (discriminator 0x11) are not decoded.
        if (buf[INNER_TYPE_OFFSET] !== DOOR_EVENT_TYPE) return
        if (buf.readUInt16BE(INNER_LEN_OFFSET) !== DOOR_EVENT_INNER_LEN) return
        if (buf.length < DOOR_EVENT_OFFSET + 1) return
        if (buf[DOOR_EVENT_DISCRIMINATOR_OFFSET] !== DOOR_EVENT_DISCRIMINATOR) return
        this.processDoorEvent(buf)
    }

    // The door is only ever announced, never included in a status snapshot, so it stays unknown until
    // next moved. A value other than the two known ones is left alone rather than guessed at.
    private processDoorEvent(buf: Buffer) {
        const door = buf[DOOR_EVENT_OFFSET]
        if (door !== DOOR_OPEN && door !== DOOR_SHUT) return
        this.publishProperty('door', door === DOOR_OPEN ? 'ON' : 'OFF')
    }

    private processStatus(rec: Buffer) {
        const state = rec[STATE_OFFSET]
        const isOff = state === STATE_POWEROFF

        this.publishProperty('power', isOff ? 'OFF' : 'ON')
        this.publishProperty('status', STATUS.map(state))
        if (isOff) return

        this.publishProperty('course', COURSE.map(rec[COURSE_OFFSET]))
        this.publishProperty('soil', SOIL.map(rec[SOIL_OFFSET]))
        this.publishProperty('spin', SPIN.map(rec[SPIN_OFFSET]))
        this.publishProperty('temp', TEMP.map(rec[TEMP_OFFSET]))
        this.publishProperty('rinse', RINSE.map(rec[RINSE_OFFSET]))
        this.publishProperty('dry_level', DRY_LEVEL.map(rec[DRY_LEVEL_OFFSET]))
        this.publishProperty('dry_enabled', rec[DRY_LEVEL_OFFSET] !== 0 ? 'ON' : 'OFF')
        this.publishProperty('remaining_time', rec.readUInt16LE(REMAIN_TIME_OFFSET))
        this.publishProperty('initial_time', rec.readUInt16LE(INITIAL_TIME_OFFSET))
        // Spent power resets at the wash -> dry boundary, so it reads per-phase; it still counts up
        // within a phase, which is what total_increasing wants to see.
        this.publishProperty('energy', rec.readUInt16LE(SPENT_POWER_OFFSET))

        // Big-endian delay count (see RESERVE_TIME_OFFSET); armed when the delay flag is set or a
        // nonzero count is pending.
        const reserve = rec.readUInt16BE(RESERVE_TIME_OFFSET)
        this.publishProperty('reserve_time', reserve)
        this.publishProperty('delay_wash', (rec[OPT4_OFFSET] & OPT4_DELAY) !== 0 || reserve > 0 ? 'ON' : 'OFF')

        this.publishProperty('buzzer', BUZZER.map(rec[BUZZER_OFFSET]))
        this.publishProperty('ez_dispense_detergent', EZ_DISPENSE.map(rec[EZ_DETERGENT_OFFSET]))
        this.publishProperty('ez_dispense_softener', EZ_DISPENSE.map(rec[EZ_SOFTENER_OFFSET]))

        const opt1 = rec[OPT1_OFFSET]
        this.publishProperty('turbo_wash', (opt1 & OPT1_TURBO_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('pre_wash', (opt1 & OPT1_PRE_WASH) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('auto_soak', (opt1 & OPT1_AUTO_SOAK) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('steam', (rec[OPT2_OFFSET] & OPT2_STEAM) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('fresh_care', (rec[OPT5_OFFSET] & OPT5_FRESH_CARE) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('child_lock', (rec[OPT3_OFFSET] & OPT3_CHILD_LOCK) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('drum_light', (rec[OPT3_OFFSET] & OPT3_DRUM_LIGHT) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('extra_rinse', (rec[OPT4_OFFSET] & OPT4_EXTRA_RINSE) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('remote_maintain', (rec[OPT6_OFFSET] & OPT6_REMOTE_MAINTAIN) !== 0 ? 'ON' : 'OFF')
        this.publishProperty('door_lock', rec[DOOR_LOCK_OFFSET] !== 0 ? 'ON' : 'OFF')
        // Still not located: the error code, and the meaning of rec[23] (tracks the course) and
        // rec[27] (tracks the rinse steps).
    }
}
