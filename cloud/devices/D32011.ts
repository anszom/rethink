import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import { Enum } from '@/util/enum'
import { FLAG1_DOOR_OPEN, OPTION_EXTRA_DRY, OPTION_HIGH_TEMP, unpackStatus } from './dishwasher_common'
import D0211 from './D0211'

// LG D32011 ThinQ dishwasher (deviceType 204), sold as the ADFD5448AT (US, built-under, non-steam).
//
// Reverse-engineered against a live appliance through a bridge wire capture, with the fields
// cross-checked against the model's ThinQ modelJson. It is the D0211 core plus the settings screen
// (as D2201 adds it), with two model-specific differences:
//
//   * The course and option bytes are live in the Ready state (state 0x01), not only while running.
//     Every option toggle and course switch in the capture was made at state 0x01 with the door
//     closed, so those fields gate on Ready/Running/Pause like D30 rather than on Running alone
//     like D0211.
//   * It is non-steam, so the steam option (0x80) is dropped.
//
// Verified on this appliance (bridge capture, door closed, Normal selected):
//   flags1  0x01 child lock (the Control Lock key), 0x02 door (0x66 -> 0x64 on close), 0x04 set at
//           rest (rinse refill, D0211's bit), 0x20/0x40 set (machine-clean reminder / clean
//           indicator light, D2201's bits)
//   options 0x02 energy saver, 0x04 extra dry, 0x08 high temp, 0x10 dual zone, 0x40 half load -
//           each toggled individually, one bit each
//   options half load is 3-state on this model (the modelJson HalfLoad enum: OFF/LOWER/UPPER): 0x40
//           upper, 0x20 lower - both confirmed live, the bottom-half bit (0x20) by toggling the panel
//           through off -> top -> bottom against an Energy-Saver-on baseline (0x22 / 0x42 / 0x02)
//   body[13] rinse level = 2 (the modelJson default LEVEL_2), body[14] softening level = 0 (LEVEL_0)
//   32 D8   tub-clean counter (0x38), resent unchanged at power-on
//
// Still absent: steam (non-steam model), auto-door (no button on this panel), the smart-course
// ("downloaded cycle") loader (its F0 25 command was not captured here), and error codes.

const CLASS_BYTE = 0x32
// [flag][0x18 length] + 24-byte status body
const STATUS_RECORD_LENGTH = 26

// Settings readback lives in the status record; the write command (F0 26, below) uses a different
// bit layout, so the two constant sets stay apart. Positions are D2201's, which this model shares.
const FLAG1_CHIME_SOUND = 0x10
const FLAG1_MACHINE_CLEAN_REMINDER = 0x20
const FLAG1_CLEAN_INDICATOR_LIGHT = 0x40

const SETTING_MACHINE_CLEAN_REMINDER = 0x01
const SETTING_CHIME_SOUND = 0x04
const SETTING_CLEAN_INDICATOR_LIGHT = 0x10

// Half load is a 3-state selection on this model, not the single bit the D0211/D30 handlers assume.
// The options byte carries 0x40 for the upper basket and 0x20 for the lower one (each confirmed
// live against a 2-state Energy-Saver baseline); the modelJson spells the same thing as HalfLoad
// OFF/LOWER/UPPER, so it publishes as one enum sensor rather than the inherited binary half_load.
const HALF_LOAD_UPPER = 0x40
const HALF_LOAD_LOWER = 0x20

const HALF_LOADS = Enum.of({ Off: 0x00, Upper: HALF_LOAD_UPPER, Lower: HALF_LOAD_LOWER })

const MAX_LEVEL = 4

const SETTING_SWITCH_KEYS = {
    chime_sound: 'chimeSound',
    machine_clean_reminder: 'machineCleanReminder',
    clean_indicator_light: 'cleanIndicatorLight',
} as const

const SETTING_LEVEL_KEYS = {
    rinse_level: 'rinseLevel',
    softening_level: 'softeningLevel',
} as const

// US panel names; codes from the modelJson's ConvertingRule.Course. Normal (0x05) and Heavy (0x02)
// were seen selected on the panel.
const COURSES = Enum.of({
    Off: 0x00,
    Auto: 0x01,
    Heavy: 0x02,
    Delicate: 0x03,
    Turbo: 0x04,
    Normal: 0x05,
    Rinse: 0x06,
    Refresh: 0x07,
    Express: 0x08,
    'Machine Clean': 0x09,
    'Download cycle': 0x0b,
})

export default class Device extends D0211 {
    // The latest settings read back from the appliance; undefined until the first status record.
    settings?: {
        rinseLevel: number
        softeningLevel: number
        chimeSound: boolean
        machineCleanReminder: boolean
        cleanIndicatorLight: boolean
    }

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta)

        // Start from D0211's config (the core we want). Drop steam (non-steam model) and the
        // inherited binary half_load (this model is 3-state, published as the half_load enum below),
        // then rename the course table to this panel's US names and add the settings screen.
        const config = this.config!
        const { steam: _steam, half_load: _half_load, ...components } = config.components
        this.setConfig(
            allowExtendedType({
                ...config,
                components: {
                    ...components,
                    course: { ...components.course, options: COURSES.options },
                    half_load: {
                        platform: 'sensor',
                        unique_id: '$deviceid-half_load',
                        state_topic: '$this/half_load',
                        name: 'Half load',
                        icon: 'mdi:package-variant-closed-minus',
                        device_class: 'enum',
                        options: HALF_LOADS.options,
                    },
                    rinse_level: {
                        platform: 'number',
                        icon: 'mdi:water-plus',
                        entity_category: 'config',
                        unique_id: '$deviceid-rinse_level',
                        state_topic: '$this/rinse_level',
                        command_topic: '$this/rinse_level/set',
                        name: 'Rinse aid dispenser level',
                        min: 0,
                        max: MAX_LEVEL,
                        step: 1,
                    },
                    softening_level: {
                        platform: 'number',
                        icon: 'mdi:water-opacity',
                        entity_category: 'config',
                        unique_id: '$deviceid-softening_level',
                        state_topic: '$this/softening_level',
                        command_topic: '$this/softening_level/set',
                        name: 'Softening level',
                        min: 0,
                        max: MAX_LEVEL,
                        step: 1,
                    },
                    chime_sound: {
                        platform: 'switch',
                        icon: 'mdi:volume-high',
                        entity_category: 'config',
                        unique_id: '$deviceid-chime_sound',
                        state_topic: '$this/chime_sound',
                        command_topic: '$this/chime_sound/set',
                        name: 'Chime sound',
                    },
                    machine_clean_reminder: {
                        platform: 'switch',
                        icon: 'mdi:bell-outline',
                        entity_category: 'config',
                        unique_id: '$deviceid-machine_clean_reminder',
                        state_topic: '$this/machine_clean_reminder',
                        command_topic: '$this/machine_clean_reminder/set',
                        name: 'Machine clean reminder',
                    },
                    clean_indicator_light: {
                        platform: 'switch',
                        icon: 'mdi:lightbulb',
                        entity_category: 'config',
                        unique_id: '$deviceid-clean_indicator_light',
                        state_topic: '$this/clean_indicator_light',
                        command_topic: '$this/clean_indicator_light/set',
                        name: 'Clean indicator light',
                    },
                },
            }),
        )
    }

    formatCourse(value: number) {
        const name = COURSES.map(value)
        if (name === undefined) this.log('undecoded course', value.toString(16))
        return name
    }

    // D0211's records, with the course and option bytes gated on Ready/Running/Pause instead of
    // Running alone: on this model they hold a live selection in the Ready state (state 0x01), where
    // the panel shows the chosen course and options before Start. The settings readback is appended.
    processStatus(curStatus: Buffer): boolean {
        if (curStatus[1] != STATUS_RECORD_LENGTH - 2) return false

        const data = curStatus.subarray(2)
        const s = unpackStatus(data)

        if (
            s.initialTimeMinute > 59 ||
            s.remainingTimeMinute > 59 ||
            s.initialTimeHour > 99 ||
            s.remainingTimeHour > 99
        ) {
            this.log('suspect time fields', curStatus.toString('hex'))
            return false
        }

        this.publishProperty('initial_time', s.initialTimeHour * 60 + s.initialTimeMinute)
        this.publishProperty('remaining_time', s.remainingTimeHour * 60 + s.remainingTimeMinute)

        this.publishProperty('status', this.formatStatus(s.state))
        this.publishProperty('process', this.formatProcess(s.process))

        const active = s.state === 0x01 || s.state === 0x02 || s.state === 0x03
        this.publishProperty('course', active ? this.formatCourse(s.course) : 'Off')

        const option = (bit: number) => (active && s.options & bit ? 'ON' : 'OFF')
        this.publishProperty('delay_start', option(0x01))
        this.publishProperty('energy_saver', option(0x02))
        this.publishProperty('extra_dry', option(OPTION_EXTRA_DRY))
        this.publishProperty('high_temp', option(OPTION_HIGH_TEMP))
        this.publishProperty('dual_zone', option(0x10))

        // Half load is a 3-state selection; off (or inactive state) reads Off.
        const half =
            !active || !(s.options & (HALF_LOAD_UPPER | HALF_LOAD_LOWER))
                ? 'Off'
                : s.options & HALF_LOAD_UPPER
                  ? 'Upper'
                  : 'Lower'
        this.publishProperty('half_load', half)

        this.publishProperty('child_lock', s.flags1 & 0x01 ? 'OFF' : 'ON')
        this.publishProperty('door', s.flags1 & FLAG1_DOOR_OPEN ? 'ON' : 'OFF')
        this.publishProperty('rinse_refill', s.flags1 & 0x04 ? 'ON' : 'OFF')
        this.publishProperty('salt_refill', s.flags1 & 0x08 ? 'ON' : 'OFF')

        // This readback also arms the settings write path: until it has run once, writes are refused.
        this.settings = {
            rinseLevel: s.rinseLevel,
            softeningLevel: s.saltLevel,
            chimeSound: (s.flags1 & FLAG1_CHIME_SOUND) !== 0,
            machineCleanReminder: (s.flags1 & FLAG1_MACHINE_CLEAN_REMINDER) !== 0,
            cleanIndicatorLight: (s.flags1 & FLAG1_CLEAN_INDICATOR_LIGHT) !== 0,
        }
        this.publishProperty('rinse_level', this.settings.rinseLevel)
        this.publishProperty('softening_level', this.settings.softeningLevel)
        this.publishProperty('chime_sound', this.settings.chimeSound ? 'ON' : 'OFF')
        this.publishProperty('machine_clean_reminder', this.settings.machineCleanReminder ? 'ON' : 'OFF')
        this.publishProperty('clean_indicator_light', this.settings.cleanIndicatorLight ? 'ON' : 'OFF')
        return true
    }

    sendSettings() {
        if (!this.settings) return
        const s = this.settings
        let flags = 0
        if (s.machineCleanReminder) flags |= SETTING_MACHINE_CLEAN_REMINDER
        if (s.chimeSound) flags |= SETTING_CHIME_SOUND
        if (s.cleanIndicatorLight) flags |= SETTING_CLEAN_INDICATOR_LIGHT
        this.send(Buffer.from([0xf0, 0x26, s.rinseLevel, s.softeningLevel, flags]))
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop in SETTING_LEVEL_KEYS || prop in SETTING_SWITCH_KEYS) {
            // A settings write is a full snapshot, so the current values must be known first - a
            // snapshot built from defaults would silently overwrite the appliance's other settings.
            if (!this.settings) {
                this.log('refusing settings write: no status record received yet')
                return
            }

            if (prop in SETTING_LEVEL_KEYS) {
                const level = parseInt(mqttValue, 10)
                if (isNaN(level) || level < 0 || level > MAX_LEVEL) return
                this.settings[SETTING_LEVEL_KEYS[prop as keyof typeof SETTING_LEVEL_KEYS]] = level
            } else {
                this.settings[SETTING_SWITCH_KEYS[prop as keyof typeof SETTING_SWITCH_KEYS]] = mqttValue === 'ON'
            }
            this.sendSettings()
        } else {
            this.log(`unsupported property ${prop} (value ${mqttValue})`)
        }
    }
}
