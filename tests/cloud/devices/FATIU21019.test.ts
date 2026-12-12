import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/FATIU21019'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'FATIU21019'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '0.0.0' }

// Real frames from a WM8980HVA; each comment names the cloud fields that confirmed it.

// Single-record 0xEB snapshot right after the washer reconnected, before any course was chosen: cloud
// state:"POWEROFF", remainTimeMinute 1.
const EB_SNAPSHOT = buf(
    'aaff200a004200654f000100eb00300000000e0000000000000000000001000000000000000169000000002200000000000000000000000000000000000000788dbb',
)

// Power pressed: cloud state:"INITIAL" with preState:"POWEROFF" and drumLight:"DRUMLIGHT_ON", no course yet.
const POWER_ON = buf(
    'aaff200a0072006574000100ec00600000000e00000000000000000000010000000000000001690000000022000000000000000000000000000000000000000000000e00000000000000000000000000000000000100690000000022000000000000000040000000000000000000007280bb',
)

// Normal selected: cloud course:"NORMAL", soilWash:"SOILWASH_NORMAL", temp:"FL27_TEMP_WARM", spin:"SPIN_HIGH",
// turboWash:"TURBOWASH_ON", AIDDLed:"AIDDLed_ON", remainTimeMinute and initialTimeMinute 48.
const NORMAL = buf(
    'aaff200a00720065b0000100ec00600005100e102300000000000000007d007d000000000100690000000122000000000020000040000000000000000000000003100e0f2e000000000000000030003000000000010069000000012200000000002000004000000100000000000000e87abb',
)

// Delicates: cloud course:"DELICATES", temp:"FL27_TEMP_COLD", spin:"SPIN_MEDIUM", loadLevel:"LOAD_LEVEL_7",
// rinseCount:"RINSE_2", 45 minutes.
const DELICATES = buf(
    'aaff200a00720065a0000100ec00600003100e0f2e00000000000000003000300000000001006900000001220000000000200000400000010000000000000000030e0e0e1600000000000000002d002d000000000100690700000222000000000000000040000000000000000000005f65bb',
)

// Perm. Press: cloud course:"PERM_PRESS", 42 minutes, loadLevel:"LOAD_AUTO_DETECT".
const PERM_PRESS = buf(
    'aaff200a00720065a2000100ec006000030e0e0e1600000000000000002d002d000000000100690700000222000000000000000040000000000000000000000003100e0e3000000000000000002a002a00000000010069000000012200000000002000004000000000000000000000e5d8bb',
)

// Towels: cloud course:"TOWELS", spin:"SPIN_EXTRA_HIGH", 61 minutes.
const TOWELS = buf(
    'aaff200a00720065a4000100ec00600003100e0e3000000000000000002a002a000000000100690000000122000000000020000040000000000000000000000003100e105400000000000000003d003d00000000010069000000032200000000000000004000000000000000000000104dbb',
)

// Sportswear: cloud course:"SPORTS_WEARS".
const SPORTSWEAR = buf(
    'aaff200a00720065a5000100ec00600003100e105400000000000000003d003d000000000100690000000322000000000000000040000000000000000000000003100e0e4f00000000000000003d003d000000000100690700000222000000000000000040000000000000000000004528bb',
)

// Speed Wash: cloud course:"SPEEDWASH", soilWash:"SOILWASH_LIGHT", temp:"FL27_TEMP_HOT", 15 minutes.
const SPEED_WASH = buf(
    'aaff200a00720065a6000100ec00600003100e0e4f00000000000000003d003d000000000100690700000222000000000000000040000000000000000000000001120e104a00000000000000000f000f00000000010069070000012200000000000000004000000000000000000000d38bbb',
)

// Downloaded: cloud course:"DOWNLOAD" with baseDownloadCourseData:"SMALL_LOAD".
const DOWNLOADED = buf(
    'aaff200a00720065a8000100ec00600001120e104a00000000000000000f000f000000000100690700000122000000000000000040000000000000000000000003100e0fff00000000000000002d002d00000044010069000000022200000000000000004000000000000000000000c952bb',
)

// Tub Clean: cloud course:"TUB_CLEAN", steam:"STEAM_ON", temp:"NO_TEMP", soilWash:"NO_SOILWASH", 89 minutes.
const TUB_CLEAN = buf(
    'aaff200a00720065a9000100ec00600003100e0fff00000000000000002d002d000000440100690000000222000000000000000040000000000000000000000000000e0e550000000000000000590059000000000100690000000222000000000000100040000000000000000000002112bb',
)

// Allergiene: cloud course:"ALLERGYCARE", 129 minutes.
const ALLERGIENE = buf(
    'aaff200a00720065ab000100ec00600000000e0e550000000000000000590059000000000100690000000222000000000000100040000000000000000000000000000e0f0500000000000000008100810000000001006900000002220000000000001000400000000000000000000061a9bb',
)

// Bright Whites: cloud course:"WHITE", temp:"FL27_TEMP_HOT".
const BRIGHT_WHITES = buf(
    'aaff200a00720065ac000100ec00600000000e0f050000000000000000810081000000000100690000000222000000000000100040000000000000000000000003120e0f5a00000000000000002e002e000000000100690000000122000000000020000040000001000000000000006e83bb',
)

// Bedding: cloud course:"BULKY_LARGE", 66 minutes.
const BEDDING = buf(
    'aaff200a00720065ae000100ec00600003120e0f5a00000000000000002e002e000000000100690000000122000000000020000040000001000000000000000003100e0e0d000000000000000042004200000000010069070000022200000000000000004000000000000000000000e442bb',
)

// Heavy Duty: cloud course:"HEAVYDUTY", soilWash:"SOILWASH_HEAVY", spin:"SPIN_EXTRA_HIGH", 125 minutes.
const HEAVY_DUTY = buf(
    'aaff200a00720065af000100ec00600003100e0e0d0000000000000000420042000000000100690700000222000000000000000040000000000000000000000005100e102300000000000000007d007d000000000100690000000122000000000020000040000000000000000000000d74bb',
)

// Spin Only (Extra Rinse held): cloud course:"SPIN_ONLY", temp:"NO_TEMP", soilWash:"NO_SOILWASH", 11 minutes.
const SPIN_ONLY = buf(
    'aaff200a0072006648000100ec00600003100e102e0000000000000000410041000000000100690000000122000000000020000000000001000000000000000000000e0f4e00000000000000000b000b00000000010069070000002200000000000000000000000000000000000000398abb',
)

// Temp pressed on Normal: cloud temp:"FL27_TEMP_HOT".
const TEMP_HOT = buf(
    'aaff200a00720065c5000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003120e0f2e000000000000000030003000000000010069000000012200000000002000000000000100000000000000b9a4bb',
)

// Temp pressed again: cloud temp:"FL27_TEMP_TAPCOLD".
const TEMP_TAP_COLD = buf(
    'aaff200a00720065c6000100ec00600003120e0f2e00000000000000003000300000000001006900000001220000000000200000000000010000000000000000030d0e0f2e000000000000000030003000000000010069000000012200000000002000000000000100000000000000f995bb',
)

// Spin pressed on Normal: cloud spin:"SPIN_LOW", 56 minutes.
const SPIN_LOW = buf(
    'aaff200a00720065cc000100ec00600003100e102e0000000000000000410041000000000100690000000122000000000020000000000001000000000000000003100e0d2e0000000000000000380038000000000100690000000122000000000020000000000001000000000000002849bb',
)

// Soil pressed on Normal: cloud soilWash:"SOILWASH_NORMAL_HEAVY", 53 minutes.
const SOIL_NORMAL_HEAVY = buf(
    'aaff200a00720065d1000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000004100e0f2e0000000000000000350035000000000100690000000122000000000020000000000001000000000000000c7bbb',
)

// Soil pressed through Heavy to Light/Normal: cloud soilWash:"SOILWASH_LIGHT_NORMAL".
const SOIL_LIGHT_NORMAL = buf(
    'aaff200a00720065d4000100ec00600005100e0f2e00000000000000007c007c000000000100690000000122000000000020000000000000000000000000000002100e0f2e00000000000000002e002e00000000010069000000012200000000002000000000000100000000000000c2d4bb',
)

// Signal pressed: cloud buzzer:"BUZZER_4".
const SIGNAL_ON = buf(
    'aaff200a00720065d9000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003100e0f2e000000000000000030003000000000010069000000012204000000002000000000000100000000000000c73cbb',
)

// Signal held for 3 seconds: cloud drumLight:"DRUMLIGHT_ON".
const DRUM_LIGHT_ON = buf(
    'aaff200a00720065df000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003100e0f2e000000000000000030003000000000010069000000012200000000002000004000000100000000000000d264bb',
)

// Steam pressed on Normal: cloud steam:"STEAM_ON" with temp:"NO_TEMP" and soilWash:"NO_SOILWASH", 133 minutes.
const STEAM_ON = buf(
    'aaff200a00720065e4000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000000000e0f2e000000000000000085008500000000010069000000012200000000002010000000000100000000000000bfb4bb',
)

// Pre-wash pressed: cloud preWash:"PREWASH_ON", 63 minutes.
const PRE_WASH_ON = buf(
    'aaff200a00720065f1000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003100e0f2e00000000000000003f003f000000000100690000000122000000000060000000000001000000000000003ff1bb',
)

// Extra Rinse pressed: cloud rinse:"RINSE_PLUS", extraRinse:"EXTRARINSE_ON".
const EXTRA_RINSE_PLUS = buf(
    'aaff200a00720065f5000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003100f0f2e0000000000000000360036000000000100690000000222000000000020000000004001000000000000006e2ebb',
)

// Extra Rinse pressed twice more: cloud rinse:"RINSE_PLUS3".
const EXTRA_RINSE_PLUS3 = buf(
    'aaff200a00720065f7000100ec0060000310100f2e00000000000000003c003c00000000010069000000032200000000002000000000400100000000000000000310110f2e000000000000000042004200000000010069000000042200000000002000000000400100000000000000fcf5bb',
)

// Cold Wash pressed: cloud coldWash:"COLDWASH_ON" with temp:"FL27_TEMP_COLD", 68 minutes.
const COLD_WASH_ON = buf(
    'aaff200a00720065fd000100ec00600003100e0f2e00000000000000003000300000000001006900000001220000000000200000000000010000000000000000030e0e0f2e000000000000000044004400000000010069000000012200000000002400000000000100000000000000e300bb',
)

// Delay Wash pressed once: cloud delay:"DELAY_ON", reserveTimeMinute 60.
const DELAY_1H = buf(
    'aaff200a0072006602000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003100e0f2e0000000000003c00300030000000000100690000000122000000000020000000008001000000000000006345bb',
)

// Delay Wash stepped up: cloud reserveTimeMinute 1080, which needs both bytes (04 38).
const DELAY_18H = buf(
    'aaff200a007200663a000100ec00600003100e0f2e000000000003fc00300030000000000100690000000122000000000020000000008001000000000000000003100e0f2e0000000000043800300030000000000100690000000122000000000020000000008001000000000000000ca7bb',
)

// Steam held for 3 seconds: cloud childLock:"CHILDLOCK_ON".
const CONTROL_LOCK_ON = buf(
    'aaff200a007200660a000100ec00600003100e0f2e000000000000f000300030000000000100690000000122000000000020000000008001000000000000000003100e0f2e000000000000f000300030000000000100690000000122000000000020000020008001000000000000000d01bb',
)

// Cold Wash held for Remote Start with the door not properly shut: the panel flashed dE1 and the
// cloud reported error:"ERROR_DE1".
const ERROR_DE1 = buf(
    'aaff200a0072006673000100ec00600003100e0f2e0000000000000000300030000000000100690000000122000000000020000000000001000000000000000003100e0f2e0000000000000000300030000014000100690000000122000000000020000000000001000000000000002a4fbb',
)

// Power pressed to clear it: cloud error:"ERROR_NO", state:"POWEROFF".
const ERROR_CLEARED_OFF = buf(
    'aaff200a007200669b000100ec00600003100e0f2e0000000000000000300030000014000100690000000122000000000020000040000001000000000000000000000e000000000000000000000100000000000000016900000000220000000000000000400000000000000000000074cdbb',
)

// Speed Wash, Cold Wash held with the door shut: cloud remoteStart:"REMOTE_START_ON".
const REMOTE_START_ON = buf(
    'aaff200a00720066b5000100ec00600001120e104a00000000000000000f000f000000000100690700000122000000000000000040000000000000000000000001120e104a00000000000000000f000f00000000010069070000012200000000000000005000000000000000000000180ebb',
)

// Started from the LG app: cloud state:"RUNNING", preState:"CONFIRM_START_FOR_CONTROL".
const RUNNING = buf(
    'aaff200a00720066d6000100ec00600001120e104a00000000000000000f000f000000000100690700000122000000000000000050000000000000000000000001120e104a00000000000000000f000f000000000b2469070000012200000000000000001000000000000000000000f337bb',
)

// Paused from the LG app: cloud state:"PAUSE", preState:"RUNNING", drumLight:"DRUMLIGHT_ON".
const PAUSED = buf(
    'aaff200a00720066dc000100ec00600001120e104a00000000000000000f000f000000000b24690700000122000000000000000010000000000000000000000001120e104a00000000000000000f000f00000000020b6907000001220000000000000000500000000000000000000070f2bb',
)

// TurboWash held for Add Item while running: cloud state:"ADD_DRAIN", addGarment:"ADDGARMENT_ON".
// Code 5 is labelled Filling, as on the other LG washers.
const ADD_ITEM = buf(
    'aaff200a00720066f8000100ec00600001120e104a00000000000000000f000f000000000b24690700000122000000000000000010000000000000000000000001120e104a00000000000000000f000f00000000050b690700000122000000000000000080000000000000000000001b7ebb',
)

// Running to the end: cloud state:"RINSING", remainTimeMinute 12, courseSpendPower 36.
const RINSING = buf(
    'aaff200a0072006794000100ec00600001120e104a00000000000000000d000f001200000b24690700000122000000000000000010000000000000000000000000120e104a00000000000000000c000f002400000c0b690700000122000000000000000010000000000000000000006bddbb',
)

// cloud state:"SPINNING", remainTimeMinute 9, temp:"NO_TEMP", courseSpendPower 38.
const SPINNING = buf(
    'aaff200a00720067c4000100ec00600000120e104a00000000000000000a000f002500000c0b690700000122000000000000000010000000000000000000000000000e104a000000000000000009000f002600000e0c69070000002200000000000000001000000000000000000000b705bb',
)

// cloud remainTimeMinute 1, courseSpendPower 60.
const SPIN_LAST_MINUTE = buf(
    'aaff200a007200685e000100ec00600000000e104a000000000000000002000f003600000e0c690700000022000000000000000010000000000000000000000000000e104a000000000000000001000f003c00000e0c690700000022000000000000000010000000000000000000001614bb',
)

// cloud state:"END", course:"NOT_SELECTED", drumLight:"DRUMLIGHT_ON", courseSpendPower:10 (the counter
// restarted from 0 when the cycle was restarted after a pause).
const END = buf(
    'aaff200a007200694a000100ec00600000000e0d4a000000000000000001000e000800000e24690700000022000000000000000010000000000000000000000000000e00000000000000000000010000000a0000100e69000000002200000000000000004000000000000000000000f43bbb',
)

// cloud state:"POWEROFF", preState:"END".
const POWER_OFF_AFTER_END = buf(
    'aaff200a0072006951000100ec00600000000e00000000000000000000010000000a0000100e690000000022000000000000000040000000000000000000000000000e00000000000000000000010000000a0000001069000000002200000000000000004000000000000000000000dba4bb',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function feed(frames: Buffer[]) {
    const { ha, thinq } = makeDevice()
    for (const f of frames) thinq.emit('data', f)
    return ha.devices[DEVICE_ID].properties
}

describe('FATIU21019', () => {
    test('start() sends the same status query LG sent this washer on connect', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.start()
        assert.equal(hex(thinq.outbox[0]), 'AA12F0ED1121010000001804111200005EBB')
    })

    test('the single-record 0xEB snapshot decodes', () => {
        const p = feed([EB_SNAPSHOT])
        assert.equal(p.power, 'OFF')
        assert.equal(p.status, 'Off')
        assert.equal(p.remaining_time, 0)
        assert.equal(p.initial_time, 0)
    })

    test('power on with no course chosen yet', () => {
        const p = feed([POWER_ON])
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Standby')
        assert.equal(p.course, 'None')
        assert.equal(p.drum_light, 'ON')
    })

    test('a selected course decodes with all of its settings', () => {
        const p = feed([NORMAL])
        assert.equal(p.course, 'Normal')
        assert.equal(p.soil, 'Normal')
        assert.equal(p.temp, 'Warm')
        assert.equal(p.spin, 'High')
        assert.equal(p.rinse, 'Normal')
        assert.equal(p.turbo_wash, 'ON')
        assert.equal(p.pre_wash, 'OFF')
        assert.equal(p.cold_wash, 'OFF')
        assert.equal(p.steam, 'OFF')
        assert.equal(p.ai, 'ON')
        assert.equal(p.remaining_time, 48)
        assert.equal(p.initial_time, 48)
        assert.equal(p.error_state, 'OFF')
        assert.equal(p.error_message, '-')
        assert.equal(p.tub_clean_count, 34)
    })

    test('every dial position and Spin Only decode to the panel name and the cloud minutes', () => {
        const cases: [Buffer, string, number][] = [
            [HEAVY_DUTY, 'Heavy Duty', 125],
            [BEDDING, 'Bedding', 66],
            [BRIGHT_WHITES, 'Bright Whites', 46],
            [ALLERGIENE, 'Allergiene', 129],
            [TUB_CLEAN, 'Tub Clean', 89],
            [DELICATES, 'Delicates', 45],
            [PERM_PRESS, 'Perm Press', 42],
            [TOWELS, 'Towels', 61],
            [SPORTSWEAR, 'Sportswear', 61],
            [SPEED_WASH, 'Speed Wash', 15],
            [DOWNLOADED, 'Downloaded', 45],
            [SPIN_ONLY, 'Spin Only', 11],
        ]
        for (const [frame, course, minutes] of cases) {
            const p = feed([frame])
            assert.equal(p.course, course)
            assert.equal(p.remaining_time, minutes, course)
        }
    })

    test('course defaults carry their own settings', () => {
        let p = feed([DELICATES])
        assert.equal(p.temp, 'Cold')
        assert.equal(p.spin, 'Medium')
        assert.equal(p.load_level, 7)
        p = feed([PERM_PRESS])
        assert.equal(p.load_level, 'None')
        p = feed([SPEED_WASH])
        assert.equal(p.soil, 'Light')
        assert.equal(p.temp, 'Hot')
        assert.equal(p.spin, 'Extra High')
        p = feed([TUB_CLEAN])
        assert.equal(p.steam, 'ON')
        assert.equal(p.temp, 'None')
        assert.equal(p.soil, 'None')
        p = feed([HEAVY_DUTY])
        assert.equal(p.soil, 'Heavy')
        assert.equal(p.ai, 'OFF')
    })

    test('temperature, spin and soil buttons', () => {
        assert.equal(feed([TEMP_HOT]).temp, 'Hot')
        assert.equal(feed([TEMP_TAP_COLD]).temp, 'Tap Cold')
        const spin = feed([SPIN_LOW])
        assert.equal(spin.spin, 'Low')
        assert.equal(spin.remaining_time, 56)
        assert.equal(feed([SOIL_NORMAL_HEAVY]).soil, 'Normal/Heavy')
        assert.equal(feed([SOIL_LIGHT_NORMAL]).soil, 'Light/Normal')
    })

    test('option buttons', () => {
        assert.equal(feed([SIGNAL_ON]).buzzer, '4')
        assert.equal(feed([NORMAL]).buzzer, 'Off')
        assert.equal(feed([DRUM_LIGHT_ON]).drum_light, 'ON')
        assert.equal(feed([CONTROL_LOCK_ON]).child_lock, 'ON')

        const steam = feed([STEAM_ON])
        assert.equal(steam.steam, 'ON')
        assert.equal(steam.temp, 'None')
        assert.equal(steam.soil, 'None')
        assert.equal(steam.remaining_time, 133)

        const preWash = feed([PRE_WASH_ON])
        assert.equal(preWash.pre_wash, 'ON')
        assert.equal(preWash.turbo_wash, 'ON')
        assert.equal(preWash.remaining_time, 63)

        const cold = feed([COLD_WASH_ON])
        assert.equal(cold.cold_wash, 'ON')
        assert.equal(cold.temp, 'Cold')

        assert.equal(feed([EXTRA_RINSE_PLUS]).rinse, 'Plus')
        assert.equal(feed([EXTRA_RINSE_PLUS3]).rinse, 'Plus 3')
    })

    test('Delay Wash reads both bytes of its minute count', () => {
        let p = feed([DELAY_1H])
        assert.equal(p.delay_wash, 'ON')
        assert.equal(p.reserve_time, 60)
        p = feed([DELAY_18H])
        assert.equal(p.delay_wash, 'ON')
        assert.equal(p.reserve_time, 1080)
        p = feed([NORMAL])
        assert.equal(p.delay_wash, 'OFF')
        assert.equal(p.reserve_time, 0)
    })

    test('dE1 is reported and clears on power off', () => {
        let p = feed([ERROR_DE1])
        assert.equal(p.error_state, 'ON')
        assert.equal(p.error_message, 'dE1 - Door Open')
        assert.equal(p.energy, 0)
        p = feed([ERROR_CLEARED_OFF])
        assert.equal(p.error_state, 'OFF')
        assert.equal(p.error_message, '-')
        assert.equal(p.power, 'OFF')
    })

    test('an app-started Speed Wash runs through to the end', () => {
        assert.equal(feed([REMOTE_START_ON]).remote_start, 'ON')

        let p = feed([RUNNING])
        assert.equal(p.status, 'Washing')
        assert.equal(p.course, 'Speed Wash')
        assert.equal(p.remote_start, 'ON')
        assert.equal(p.drum_light, 'OFF')

        p = feed([PAUSED])
        assert.equal(p.status, 'Paused')
        assert.equal(p.drum_light, 'ON')

        p = feed([ADD_ITEM])
        assert.equal(p.status, 'Filling')
        assert.equal(p.add_item, 'ON')

        p = feed([RINSING])
        assert.equal(p.status, 'Rinsing')
        assert.equal(p.remaining_time, 12)
        assert.equal(p.initial_time, 15)
        assert.equal(p.energy, 36)

        p = feed([SPINNING])
        assert.equal(p.status, 'Spinning')
        assert.equal(p.remaining_time, 9)
        assert.equal(p.temp, 'None')
        assert.equal(p.energy, 38)

        p = feed([SPIN_LAST_MINUTE])
        assert.equal(p.remaining_time, 1)
        assert.equal(p.energy, 60)

        p = feed([END])
        assert.equal(p.status, 'End')
        assert.equal(p.energy, 10)
        assert.equal(p.course, 'None')
        assert.equal(p.power, 'ON')

        p = feed([POWER_OFF_AFTER_END])
        assert.equal(p.status, 'Off')
        assert.equal(p.power, 'OFF')
        assert.equal(p.remaining_time, 0)
    })
})
