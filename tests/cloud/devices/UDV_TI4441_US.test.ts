import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/UDV_TI4441_US'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'UDV_TI4441_US'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '2.10.121' }

// Real frames from a DLEX8980V; each comment names the cloud field that confirmed it.
// 0xEB snapshot after a reconnect, dryer off after a cycle ended: cloud state:"POWEROFF", preState:"END".
const EB_OFF_AFTER_END = buf('aa2330eb001b000001000100000000000000000040a80001980400000064000000bbbb')
// Power on: cloud state:"INITIAL". The panel shows Normal, but no course is reported until the dial moves.
const POWER_ON = buf(
    'aa4030ec001b00001e001e00000000000000000000a80000000100000064000000001b01001e001e00000000000000000040a800000000000000640000005bbb',
)
// Dial to Normal: course 0x03, dryLevel:"DRYLEVEL_NORMAL", temp:"TEMP_MEDIUMHIGH", energySaver:"ENERGYSAVER_ON", 1h06.
const NORMAL = buf(
    'aa4030ec001b01001e001e00000000000000000040a80000000000000064000000001b010106010603000304000000000040aa000000000000006400000079bb',
)
// Delicates: course 0x05, temp:"TEMP_LOW", energySaver:"ENERGYSAVER_OFF", 28 min.
const DELICATES = buf(
    'aa4030ec001b010106010603000304000000000040aa0000000000000064000000001b01001c001c05000302000000000040a8000000000000006400000067bb',
)
// Air Dry: course 0x11, temp:"NO_TEMP", dryLevel:"NO_DRYLEVEL".
const AIR_DRY = buf(
    'aa4030ec001b010037003702000304000000000000a80000000000000064000000001b01001e001e11000000000000000000a800000000000000640000004fbb',
)
// Downloaded position: course 0x1a, courseDryer27inchBase and smartCourseDryer27inchBase both "SUPERDRY".
const DOWNLOADED_SUPER_DRY = buf(
    'aa4030ec001b010019001910000005000000000000a80000000000000064000000001b01003b003b1a000505000000000000a80000000064000064000000cebb',
)
// Steam Fresh: course 0x15, loadItem:"LOADITEM_2" in rec[23], 10 min.
const STEAM_FRESH = buf(
    'aa4030ec001b01003b003b1a000505000000000000a80000000064000064000000001b01000a000a15000004000000000000a80000000000000264000000d6bb',
)
// Dry level stepped to Very (rec[8]=5): dryLevel:"DRYLEVEL_VERYDRY".
const DRY_LEVEL_VERY = buf(
    'aa4030ec001b010032003203000404000000000000a80000000000000064000000001b01003b003b03000504000000000000a8000000000000006400000012bb',
)
// Dry level stepped to Damp (rec[8]=1): dryLevel:"DRYLEVEL_DAMPDRY".
const DRY_LEVEL_DAMP = buf(
    'aa4030ec001b01003b003b03000504000000000000a80000000000000064000000001b01001e001e03000104000000000000a8000000000000006400000049bb',
)
// Time Dry button: course 0x12, timeDry:"TIMEDRY_40" (rec[10]=3), temp:"TEMP_HIGH".
const TIME_DRY_40 = buf(
    'aa4030ec001b01001e001e03000104000000000040a80000000000000064000000001b010028002812000005030000000040a80000000000000064000000d1bb',
)
// Temp stepped to the panel's Low end (rec[9]=1): temp:"TEMP_ULTRALOW".
const TEMP_ULTRA_LOW = buf(
    'aa4030ec001b010028002812000005030000000040a80000000000000064000000001b010028002812000001030000000040a80000000000000064000000f3bb',
)
// More Time on Time Dry 30: rec[12]=0x05, moreLessTime:5, 35 min.
const MORE_TIME_PLUS_5 = buf(
    'aa4030ec001b01001e001e12000005020000000000a80000000000000064000000001b010023002312000005020005000000a800000000000000640000005abb',
)
// Less Time below the base: rec[12]=0xfb, moreLessTime:251 (the cloud reads the byte unsigned), 25 min.
const LESS_TIME_MINUS_5 = buf(
    'aa4030ec001b01001e001e12000005020000000000a80000000000000064000000001b0100190019120000050200fb000000a80000000000000064000000a4bb',
)
// Damp Dry Signal: rec[15] bit 0x08, dampDrySignal:"DAMPDRYSIGNAL_ON".
const DAMP_DRY_SIGNAL_ON = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000064000000001b010106010603000304000000000008aa0000000000000064000000c7bb',
)
// Wrinkle Care: rec[15] bit 0x10, wrinkleCare:"WRINKLECARE_ON".
const WRINKLE_CARE_ON = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000064000000001b010106010603000304000000000010aa0000000000000064000000cfbb',
)
// Energy Saver off by hand on Normal: rec[16] loses 0x02 and 0x80, rec[17] gains 0x04; energySaver:"ENERGYSAVER_OFF",
// AIDDLed:"AIDDLed_ON".
const ENERGY_SAVER_OFF_AI = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000064000000001b01002900290300030400000000000028040000000000006400000005bb',
)
// Signal pressed: rec[11] 0x00 -> 0x04 with the panel's On lamp. NOT cloud-confirmed: the cloud sends no field.
const SIGNAL_ON = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000064000000001b010106010603000304000400000000aa0000000000000064000000dbbb',
)
// Reduce Static (hold Damp Dry Signal): rec[15] bit 0x02, reduceStatic:"REDUCESTATIC_ON", loadItem:"LOADITEM_5".
const REDUCE_STATIC_ON = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000064000000001b010104010403000304000000000002aa0000000000000564000000d8bb',
)
// Drum light (hold Signal): rec[15] bit 0x40, no cloud field.
const DRUM_LIGHT_ON = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000264000000001b010106010603000304000000000040aa00000000000002640000009bbb',
)
// Control Lock (hold Turbo Steam): rec[15] bit 0x01, childLock:"CHILDLOCK_ON".
const CHILD_LOCK_ON = buf(
    'aa4030ec001b010106010603000304000000000000aa0000000000000264000000001b010106010603000304000000000001aa0000000000000264000000dabb',
)
// Start: state:"DRYING" (0x32), preState:"INITIAL".
const DRYING = buf(
    'aa4030ec001b010014001412000005010000000040a80000000000000064000000001b320014001412000005010000000000a900000001000000640000001cbb',
)
// Pause from the panel: state:"PAUSE", preState:"DRYING".
const PAUSED = buf(
    'aa4030ec001b320012001412000005010000000000a90000b00100000064000000001b030012001412000005010000000040a80000b4320000006400000088bb',
)
// End of a Steam Fresh run: state:"COOLING" (0x33), preState:"DRYING".
const COOLING = buf(
    'aa4030ec001b320002000a15090004000000000000a900017b0100000264000000001b330001000915090004000000000000a9000193320000026400000009bb',
)
// state:"END", preState:"COOLING".
const END = buf(
    'aa4030ec001b330001000a15090004000000000000a90001943200000264000000001b040001000a15090004000000000040a80001983300000264000000e8bb',
)
// Remote Start armed (hold Energy Saver): rec[16] bit 0x01, remoteStart:"REMOTE_START_ON".
const REMOTE_START_ARMED = buf(
    'aa4030ec001b010014001412000005010000000040a80000000000000064000000001b010014001412000005010000000040a9000000000000006400000002bb',
)
// After-cycle tumble 30 s after End: state 0x38 (Wrinkle care). Wire only: the capture's cloud feed had stopped.
const WRINKLE_CARE_TUMBLE = buf(
    'aa4030ec001b040001000701000305000000000050a80000ab3300000064000000001b380001000101000305000000000050a90000ab04000000640000008fbb',
)
// Turbo Steam pressed on Heavy Duty: rec[16] 0xa8 -> 0xac (bit 0x04) with the panel lamp. Panel-confirmed, captured
// without the cloud.
const TURBO_STEAM_ON = buf(
    'aa4030ec001b010036003601000305000000000040a80000000000000064000000001b010036003601000305000000000040ac000000000000006400000091bb',
)

function feed(frames: Buffer[]) {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    new DUT(ha.asConnection(), thinq, META)
    for (const f of frames) thinq.emit('data', f)
    return ha.devices[DEVICE_ID].properties
}

describe('UDV_TI4441_US', () => {
    test('is read-only and withholds the error entities', () => {
        const ha = new MockHAConnection()
        new DUT(ha.asConnection(), new MockThinq2Device(DEVICE_ID, META), META)
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        for (const [key, component] of Object.entries(components))
            assert.equal(component.command_topic, undefined, `${key} takes no commands`)
        assert.ok(!('error' in components))
        assert.ok(!('error_message' in components))
        assert.equal(components.wrinkle_care.platform, 'binary_sensor')
    })

    test('0xEB single-record frame decodes with the 0xEC offsets', () => {
        const p = feed([EB_OFF_AFTER_END])
        assert.equal(p.power, 'OFF')
        assert.equal(p.status, 'Off')
        assert.equal(p.remaining_time, 0)
        assert.equal(p.drum_light, 'ON')
    })
    test('power on reports Standby before the dial is moved', () => {
        const p = feed([POWER_ON])
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Standby')
        assert.equal(p.course, 'None')
    })
    test('dial courses with their reported defaults', () => {
        const n = feed([NORMAL])
        assert.equal(n.course, 'Normal')
        assert.equal(n.dry_level, 'Normal')
        assert.equal(n.temp, 'Mid High')
        assert.equal(n.remaining_time, 66)
        assert.equal(n.initial_time, 66)
        assert.equal(n.energy_saver, 'ON')
        const d = feed([DELICATES])
        assert.equal(d.course, 'Delicates')
        assert.equal(d.temp, 'Low')
        assert.equal(d.energy_saver, 'OFF')
        const a = feed([AIR_DRY])
        assert.equal(a.course, 'Air Dry')
        assert.equal(a.temp, 'Not selected')
        assert.equal(a.dry_level, 'Not selected')
        assert.equal(feed([DOWNLOADED_SUPER_DRY]).course, 'Super Dry')
    })
    test('Steam Fresh carries a load-item code', () => {
        const p = feed([STEAM_FRESH])
        assert.equal(p.course, 'Steam Fresh')
        assert.equal(p.load_item, 2)
        assert.equal(p.remaining_time, 10)
        assert.equal(feed([NORMAL]).load_item, 0)
    })
    test('dry level and temperature steps', () => {
        assert.equal(feed([DRY_LEVEL_VERY]).dry_level, 'Very')
        assert.equal(feed([DRY_LEVEL_DAMP]).dry_level, 'Damp')
        assert.equal(feed([TEMP_ULTRA_LOW]).temp, 'Ultra Low')
    })
    test('Time Dry setting and the signed More/Less offset', () => {
        const t = feed([TIME_DRY_40])
        assert.equal(t.course, 'Time Dry')
        assert.equal(t.time_dry_setting, 40)
        assert.equal(t.temp, 'High')
        assert.equal(feed([NORMAL]).time_dry_setting, 0)
        const plus = feed([MORE_TIME_PLUS_5])
        assert.equal(plus.more_less_time, 5)
        assert.equal(plus.remaining_time, 35)
        const minus = feed([LESS_TIME_MINUS_5])
        assert.equal(minus.more_less_time, -5)
        assert.equal(minus.remaining_time, 25)
    })
    test('rec[15] option bits', () => {
        assert.equal(feed([DAMP_DRY_SIGNAL_ON]).damp_dry_signal, 'ON')
        assert.equal(feed([WRINKLE_CARE_ON]).wrinkle_care, 'ON')
        assert.equal(feed([REDUCE_STATIC_ON]).reduce_static, 'ON')
        assert.equal(feed([CHILD_LOCK_ON]).child_lock, 'ON')
        assert.equal(feed([DRUM_LIGHT_ON]).drum_light, 'ON')
        const n = feed([NORMAL])
        assert.equal(n.damp_dry_signal, 'OFF')
        assert.equal(n.wrinkle_care, 'OFF')
        assert.equal(n.reduce_static, 'OFF')
        assert.equal(n.child_lock, 'OFF')
    })
    test('Energy Saver off by hand clears the automatic bit and lights the AI lamp', () => {
        const p = feed([ENERGY_SAVER_OFF_AI])
        assert.equal(p.energy_saver, 'OFF')
        assert.equal(p.energy_saver_auto, 'OFF')
        assert.equal(p.ai, 'ON')
        const n = feed([NORMAL])
        assert.equal(n.energy_saver_auto, 'ON')
        assert.equal(n.ai, 'OFF')
    })
    test('Turbo Steam follows the lamp: the option bit, or a steam course', () => {
        assert.equal(feed([TURBO_STEAM_ON]).turbo_steam, 'ON')
        assert.equal(feed([TURBO_STEAM_ON]).course, 'Heavy Duty')
        assert.equal(feed([STEAM_FRESH]).turbo_steam, 'ON')
        assert.equal(feed([NORMAL]).turbo_steam, 'OFF')
    })
    test('Signal is rec[11]', () => {
        assert.equal(feed([SIGNAL_ON]).signal, 'On')
        assert.equal(feed([NORMAL]).signal, 'Off')
    })
    test('Remote Start is rec[16] bit 0x01', () => {
        assert.equal(feed([REMOTE_START_ARMED]).remote_start, 'ON')
        assert.equal(feed([TIME_DRY_40]).remote_start, 'OFF')
    })
    test('cycle phases from start to the after-cycle tumble', () => {
        const drying = feed([DRYING])
        assert.equal(drying.status, 'Drying')
        assert.equal(drying.drum_light, 'OFF')
        assert.equal(feed([PAUSED]).status, 'Paused')
        const cooling = feed([COOLING])
        assert.equal(cooling.status, 'Cooling')
        assert.equal(cooling.remaining_time, 1)
        const end = feed([END])
        assert.equal(end.status, 'End')
        assert.equal(end.drum_light, 'ON')
        const tumble = feed([WRINKLE_CARE_TUMBLE])
        assert.equal(tumble.status, 'Wrinkle care')
        assert.equal(tumble.course, 'Heavy Duty')
        assert.equal(tumble.wrinkle_care, 'ON')
    })
})
