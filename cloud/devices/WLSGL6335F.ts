import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'

// LG gas slide-in range with InstaView and air fry, marketing model LSGL6335F, matched on modelId
// "WLSGL6335F" (thinq2 deviceType 301, modem clip_hna_v2.9.244, RTK_RTL8711am). Read-only, plus the
// clock: this appliance has no NTP and ignores the cloud's resp_timesync, so it drifts and never
// follows DST unless something writes its clock.
//
// The same family as WLSI_633_ (LSIS6338FE, the induction range): class byte 0x40, the same status
// query, and the same offsets for everything the two share. The record is shorter, 75 bytes against
// 115, and ends right after the cooktop block at rec[60]:
//
//   40 EC <record: previous state> <record: current state>     156 bytes on the wire
//   40 EB <record: current state>                               81 bytes on the wire
//
// Every offset below was confirmed live on 2026-12-07 by driving the appliance at the panel while
// rethink captured its frames (not bridged), matching each byte change to the action at the same
// second. Where a field is the same as WLSI_633_'s, that driver's notes apply too.

const RECORD_LEN = 75
const CLASS_BYTE = 0x40

// The status query WLSI_633_ captured from LG's cloud. This appliance answers it with a 0xEB frame.
const STATUS_REQUEST = 'f0ed114101000000181a1017181c272e2f33505356595c00000000000000000000000000'

// rec[14]: oven state. Idle, Preheating and Cooking were seen on Bake (Preheating until the
// setpoint, then Cooking at the beep), and modes with no preheat (Broil, Air Fry, Slow Cook, or any
// mode started with the cavity already above its setpoint) go straight to Cooking. Done, Cooling and
// Cleaning are WLSI_633_'s codes, not yet seen here.
const OVEN_STATE_OFFSET = 14
const OVEN_STATES = Enum.of({
    Idle: 0x00,
    Preheating: 0x01,
    Cooking: 0x02,
    Done: 0x03,
    Cooling: 0x04,
    Cleaning: 0x09,
})

// rec[15]: cook mode. Every code here was seen on this appliance. Warm and Proof share their codes
// with WLSI_633_; neither sets a target temperature, and both refuse to start while the oven is
// hot ("Hot" on the display, nothing on the wire). Slow Cook is this range's own (WLSI_633_ has
// none). Self Clean and Easy Clean have not been run yet.
const COOK_MODE_OFFSET = 15
const COOK_MODE_MASK = 0x7f
const COOK_MODES = Enum.of({
    Off: 0x00,
    Bake: 0x01,
    'Convection Bake': 0x03,
    'Convection Roast': 0x04,
    Broil: 0x07,
    Warm: 0x08,
    Proof: 0x09,
    'Frozen Meal': 0x0a,
    'Slow Cook': 0x0b,
    'Air Fry': 0x10,
})

// rec[32]: the level of the modes that take Hi/Lo instead of a temperature: Broil and Slow Cook
// both use it, 1 for Lo and 3 for Hi. Zero otherwise.
const LEVEL_OFFSET = 32
const LEVELS = Enum.of({
    Off: 0x00,
    Low: 0x01,
    High: 0x03,
})

// rec[21..22] and rec[23..24]: target and current temperature, big-endian 16-bit, as WLSI_633_.
// The convection modes carry the converted temperature when Auto Conversion is on: Convection Bake
// entered as 400F reads 375F.
//
// The current temperature is the display's preheat figure, not a free-running thermometer. It starts
// at 100 on a cold oven, climbs to the setpoint, and stays capped there: a Bake 200 started with the
// cavity far hotter reported 200 at once. Both read zero when no mode is running, published as
// unknown, since the cavity is not reported then and could still be hot. Values are °F: the display
// unit could not be switched remotely (see the settings below) to see whether a °C display changes them.
const TARGET_TEMP_OFFSET = 21
const CURRENT_TEMP_OFFSET = 23
const TEMP_VALUE_MASK = 0x7fff

// rec[27]: 0x04 the oven door (as WLSI_633_), 0x08 Keep Warm, set from the panel while a timed
// cook runs. 0x20 is the display's show-target hint, not published.
const FLAGS_OFFSET = 27
const FLAG_DOOR_OPEN = 0x04
const FLAG_KEEP_WARM = 0x08

// rec[11] bit 0x01: control lock, as WLSI_633_.
const CONTROL_LOCK_OFFSET = 11
const CONTROL_LOCK_MASK = 0x01

// rec[31]: bit 0x01 is Remote Start armed, as WLSI_633_. With Auto Remote on (rec[10]) it arms by
// itself whenever a remote-capable mode starts, so it reads set through every Bake, Convection,
// Air Fry, Frozen Meal and Slow Cook run here, and clear through Broil. Bit 0x08 is set whenever no
// burner is lit (the inverse of rec[60]); 0x02 and 0x04 flicker while the panel is in use and are
// not published.
const REMOTE_START_OFFSET = 31
const REMOTE_START_ARMED = 0x01

// rec[28..30]: kitchen timer seconds, minutes, hours. Counts down independently of a cook in
// progress. Nothing in the record marks the alarm ringing at zero.
const TIMER_OFFSET = 28

// rec[16..18]: what is left of a timed cook, seconds, minutes, hours. rec[19..20]: the cook time it
// was given, minutes and hours. All zero when the cook has no duration.
const REMAINING_OFFSET = 16
const COOK_TIME_OFFSET = 19

// rec[60]: the cooktop. A gas range's knobs are valves, so the appliance only knows that a burner is
// lit, not which: lighting each of the five in turn moved rec[60] from 0 to 1 every time, and
// nothing at rec[63..72], where WLSI_633_ has its other elements. rec[61] counts the minutes since
// a burner was lit (not published).
const COOKTOP_OFFSET = 60

// rec[0]: the clock format, as WLSI_633_. Confirmed by switching it with the preference write below
// (byte 2 = 0x01 selects 12-hour, 0x00 24-hour) and watching rec[0] follow within the second.
// WLSI_633_'s other settings (rec[1] auto conversion, rec[2] temperature unit, rec[10] auto remote)
// are not exposed: this range acknowledges WFV474PGV's auto conversion and display unit writes but
// ignores them, and its panel has no control for them, so they could not be confirmed.
const CLOCK_FORMAT_OFFSET = 0
const CLOCK_FORMATS = Enum.of({ '24-hour': 0, '12-hour': 1 })

// Clock write: WFV474PGV's preference command, proven on this appliance on 2026-12-07. The oven
// acknowledges it with 40 00 43 00 and the display changes within the second. The 13-byte payload
// is [hours (0-23), minutes, 0x80 x 9 = no change, 0xFF, 0x80]. Leaving byte 2 (the hour format) at
// no change keeps the format chosen on the panel: the full 0-23 hour is shown correctly in either.
// WFV474PGV writes 0x00 there, which would switch a 12-hour display to 24-hour on every sync.
//
// Note WFV474PGV's kitchen-timer write (F0 43 23 ...) does NOT work here: acknowledged the same way,
// with the timer carrying on.
const PREFERENCE_COMMAND_PREFIX = [0xf0, 0x43, 0x21, 0x0e]
const PREFERENCE_PAYLOAD_LENGTH = 13
const PREFERENCE_NO_CHANGE = 0x80
const PREFERENCE_FF_INDEX = 11

// The clock is written from rethink's local time, so the container needs TZ set to the home's
// zone. It is written on connect, from the Sync Clock button, and daily at 03:05 local, which
// follows both DST changes (02:00) within the hour.
const DAILY_SYNC_HOUR = 3
const DAILY_SYNC_MINUTE = 5

export default class Device extends AABBDevice {
    private syncTimer: ReturnType<typeof setTimeout> | undefined

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, false)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Range' }),
                components: {
                    oven_status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-oven_status',
                        state_topic: '$this/oven_status',
                        name: 'Oven status',
                        icon: 'mdi:stove',
                        device_class: 'enum',
                        options: OVEN_STATES.options,
                    },
                    oven_mode: {
                        platform: 'sensor',
                        unique_id: '$deviceid-oven_mode',
                        state_topic: '$this/oven_mode',
                        name: 'Oven mode',
                        icon: 'mdi:chef-hat',
                        device_class: 'enum',
                        options: COOK_MODES.options,
                    },
                    oven_level: {
                        platform: 'sensor',
                        unique_id: '$deviceid-oven_level',
                        state_topic: '$this/oven_level',
                        name: 'Broil / slow cook level',
                        icon: 'mdi:fire',
                        device_class: 'enum',
                        options: LEVELS.options,
                    },
                    oven_target_temperature: {
                        platform: 'sensor',
                        unique_id: '$deviceid-oven_target_temperature',
                        state_topic: '$this/oven_target_temperature',
                        name: 'Oven target temperature',
                        device_class: 'temperature',
                        unit_of_measurement: '°F',
                    },
                    oven_temperature: {
                        platform: 'sensor',
                        unique_id: '$deviceid-oven_temperature',
                        state_topic: '$this/oven_temperature',
                        name: 'Oven temperature',
                        device_class: 'temperature',
                        unit_of_measurement: '°F',
                    },
                    oven_door: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-oven_door',
                        state_topic: '$this/oven_door',
                        name: 'Oven door',
                        device_class: 'door',
                    },
                    keep_warm: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-keep_warm',
                        state_topic: '$this/keep_warm',
                        name: 'Keep warm',
                        icon: 'mdi:heat-wave',
                    },
                    cooktop: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-cooktop',
                        state_topic: '$this/cooktop',
                        name: 'Cooktop',
                        icon: 'mdi:fire',
                        device_class: 'heat',
                    },
                    cook_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-cook_time',
                        state_topic: '$this/cook_time',
                        name: 'Cook time',
                        icon: 'mdi:timelapse',
                        device_class: 'duration',
                        unit_of_measurement: 's',
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        name: 'Remaining time',
                        icon: 'mdi:timer-outline',
                        device_class: 'duration',
                        unit_of_measurement: 's',
                    },
                    timer: {
                        platform: 'sensor',
                        unique_id: '$deviceid-timer',
                        state_topic: '$this/timer',
                        name: 'Kitchen timer',
                        icon: 'mdi:timer-outline',
                        device_class: 'duration',
                        unit_of_measurement: 's',
                    },
                    control_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-control_lock',
                        state_topic: '$this/control_lock',
                        name: 'Control lock',
                        icon: 'mdi:lock', // NOT device_class 'lock' — that class is inverted (on = unlocked)
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote start',
                        icon: 'mdi:cellphone-wireless',
                        entity_category: 'diagnostic',
                    },
                    clock_sync: {
                        platform: 'button',
                        unique_id: '$deviceid-clock_sync',
                        command_topic: '$this/clock_sync/set',
                        name: 'Sync clock',
                        icon: 'mdi:clock-check-outline',
                        entity_category: 'config',
                    },
                    clock_format: {
                        platform: 'sensor',
                        unique_id: '$deviceid-clock_format',
                        state_topic: '$this/clock_format',
                        name: 'Clock format',
                        icon: 'mdi:clock-outline',
                        device_class: 'enum',
                        options: CLOCK_FORMATS.options,
                        entity_category: 'diagnostic',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
        this.syncClock()
        this.scheduleDailySync()
    }

    drop() {
        clearTimeout(this.syncTimer)
        this.syncTimer = undefined
        super.drop()
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'clock_sync' && mqttValue === 'PRESS') this.syncClock()
    }

    processAABB(buf: Buffer) {
        // 40 00 43 00 acknowledges a write; 40 B1 .. are burner events and 40 72 .. the preheat-done
        // notice, both also visible in the status record.
        if (buf.length === 4 && buf[0] === CLASS_BYTE && buf[1] === 0x00 && buf[2] === 0x43) {
            if (buf[3] !== 0x00) this.log('command rejected by the oven', buf.toString('hex'))
            return
        }
        this.processCommonStatus(buf, CLASS_BYTE, RECORD_LEN, this.processStatus)
    }

    processStatus(rec: Buffer) {
        if (rec.length !== RECORD_LEN) return

        this.publishProperty('oven_status', OVEN_STATES.map(rec[OVEN_STATE_OFFSET]))
        this.publishProperty('oven_mode', COOK_MODES.map(rec[COOK_MODE_OFFSET] & COOK_MODE_MASK))
        this.publishProperty('oven_level', LEVELS.map(rec[LEVEL_OFFSET]))

        this.publishProperty('oven_target_temperature', temperature(rec, TARGET_TEMP_OFFSET))
        this.publishProperty('oven_temperature', temperature(rec, CURRENT_TEMP_OFFSET))

        this.publishProperty('oven_door', rec[FLAGS_OFFSET] & FLAG_DOOR_OPEN ? 'ON' : 'OFF')
        this.publishProperty('keep_warm', rec[FLAGS_OFFSET] & FLAG_KEEP_WARM ? 'ON' : 'OFF')
        this.publishProperty('cooktop', rec[COOKTOP_OFFSET] ? 'ON' : 'OFF')

        this.publishProperty('cook_time', rec[COOK_TIME_OFFSET + 1] * 3600 + rec[COOK_TIME_OFFSET] * 60)
        this.publishProperty('remaining_time', duration(rec, REMAINING_OFFSET))
        this.publishProperty('timer', duration(rec, TIMER_OFFSET))

        this.publishProperty('control_lock', rec[CONTROL_LOCK_OFFSET] & CONTROL_LOCK_MASK ? 'ON' : 'OFF')
        this.publishProperty('remote_start', rec[REMOTE_START_OFFSET] & REMOTE_START_ARMED ? 'ON' : 'OFF')

        this.publishProperty('clock_format', CLOCK_FORMATS.map(rec[CLOCK_FORMAT_OFFSET]))
    }

    syncClock() {
        const now = new Date()
        this.log('setting the clock to', now.toTimeString().slice(0, 5))
        this.send(Device.clockCommand(now.getHours(), now.getMinutes()))
    }

    static clockCommand(hours: number, minutes: number): Buffer {
        const payload = Buffer.alloc(PREFERENCE_PAYLOAD_LENGTH, PREFERENCE_NO_CHANGE)
        payload[PREFERENCE_FF_INDEX] = 0xff
        payload[0] = hours
        payload[1] = minutes
        return Buffer.concat([Buffer.from(PREFERENCE_COMMAND_PREFIX), payload])
    }

    // The next DAILY_SYNC_HOUR:DAILY_SYNC_MINUTE local, recomputed each time, so a DST change moves
    // it with the wall clock instead of drifting by an hour.
    static nextDailySync(now: Date): Date {
        const next = new Date(now)
        next.setHours(DAILY_SYNC_HOUR, DAILY_SYNC_MINUTE, 0, 0)
        if (next <= now) next.setDate(next.getDate() + 1)
        return next
    }

    private scheduleDailySync() {
        clearTimeout(this.syncTimer)
        const now = new Date()
        this.syncTimer = setTimeout(
            () => {
                this.syncClock()
                this.scheduleDailySync()
            },
            Device.nextDailySync(now).getTime() - now.getTime(),
        )
        this.syncTimer.unref?.()
    }
}

function duration(rec: Buffer, offset: number): number {
    return rec[offset + 2] * 3600 + rec[offset + 1] * 60 + rec[offset]
}

function temperature(rec: Buffer, offset: number): number | undefined {
    const value = rec.readUInt16BE(offset) & TEMP_VALUE_MASK
    return value === 0 ? undefined : value
}
