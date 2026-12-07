import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ACCaps, bits, codeBits, codesOf } from '@/cloud/devices/ac/caps'
import { FAN_MODES, MODES, OP_MODES } from '@/cloud/devices/ac/enums'
import * as T from '@/cloud/devices/ac/tags'

const { COOL, DRY, FAN, AI, HEAT, AIRCLEAN, AUTO, ENERGY_SAVING } = OP_MODES

// Caps values from real captures: the RAC, POT and WIN test fixtures, and the captures in the PRs named
const SURVEY = {
    // RAC DC12RT, older firmware: no setpoint limits
    dc12rtOld: { 0x2c1: 87, 0x2c2: 380, 0x2cc: 6, 0x2cd: 15, 0x2d3: 7, 0x2d5: 3, 0x2d6: 2, 0x2da: 19841 },
    dc12rt: {
        ...{ 0x2c1: 87, 0x2c2: 380, 0x2cc: 6, 0x2cd: 7, 0x2d3: 7, 0x2d5: 3, 0x2d6: 2, 0x2dd: 0, 0x2ca: 0 },
        ...{ 0x2e1: 36, 0x2e2: 60, 0x2e3: 32, 0x2e4: 60, 0x2eb: 36, 0x2ec: 60, 0x2da: 20104 },
    },
    h09s1d: {
        ...{ 0x2c1: 119, 0x2c2: 380, 0x2cb: 0, 0x2cc: 517, 0x2cd: 15, 0x2d3: 282641, 0x2d5: 14, 0x2d6: 32768 },
        ...{ 0x2dd: 32, 0x2ca: 196608, 0x34f: 1049600, 0x350: 18, 0x374: 4, 0x2f0: 8, 0x192: 84 },
        ...{ 0x2e1: 36, 0x2e2: 60, 0x2e3: 32, 0x2e4: 60, 0x2eb: 36, 0x2ec: 60, 0x2da: 20153 },
    },
    coolOnly: { 0x2c1: 15, 0x2c2: 380, 0x2cd: 5 }, // #340/#349
    usQ19mwze: { 0x2c1: 7, 0x2c2: 380, 0x2cb: 0, 0x2cc: 4, 0x2cd: 8388621 }, // #278/#279/#281
    s3nw18tzxba: { 0x2c1: 87, 0x2c2: 510, 0x2cb: 4, 0x2cc: 0, 0x2cd: 48 }, // #295/#143
    pot: {
        ...{ 0x2c1: 7, 0x2c2: 84, 0x2cd: 16, 0x2d3: 16390, 0x2d5: 96 },
        ...{ 0x2e1: 32, 0x2e2: 60, 0x2e3: 32, 0x2e4: 60, 0x2da: 1135 },
    },
    win: { 0x2c1: 263, 0x2c2: 84, 0x2cc: 0, 0x2cd: 0, 0x2d3: 20502, 0x2e1: 32, 0x2e2: 60, 0x2e3: 32, 0x2e4: 60 }, // #284
    duct: { 0x2c1: 87, 0x2c2: 84, 0x2cb: 4, 0x2cd: 0 }, // #211
    cst: { 0x2c1: 15, 0x2c2: 469, 0x2cb: 4102, 0x2cd: 2089015 }, // #101
}

describe('AC caps decoder', () => {
    test('bit helpers', () => {
        assert.equal(bits(MODES, 'cool', 'dry'), 0b11)
        assert.equal(bits(FAN_MODES, 'low', 'auto'), (1 << 2) | (1 << 8))
        assert.equal(codeBits(COOL, HEAT), 0b10001)
        assert.deepEqual(codesOf(380), [2, 3, 4, 5, 6, 8])
        assert.throws(() => bits(MODES, 'nope' as 'cool'))
    })

    test('opMode: bit n is OP_MODE code n', () => {
        const modes = (raw: Record<number, number>) => new ACCaps(raw).modes
        assert.deepEqual(modes(SURVEY.dc12rt), [COOL, DRY, FAN, HEAT, AUTO])
        assert.deepEqual(modes(SURVEY.h09s1d), [COOL, DRY, FAN, HEAT, AIRCLEAN, AUTO])
        assert.deepEqual(modes(SURVEY.coolOnly), [COOL, DRY, FAN, AI])
        assert.deepEqual(modes(SURVEY.usQ19mwze), [COOL, DRY, FAN])
        assert.deepEqual(modes(SURVEY.win), [COOL, DRY, FAN, ENERGY_SAVING])
    })

    test('windStrength: bit n is WIND_STRENGTH code n', () => {
        const fans = (raw: Record<number, number>) => new ACCaps(raw).fans
        assert.deepEqual(fans(SURVEY.dc12rt), [2, 3, 4, 5, 6, 8])
        assert.deepEqual(fans(SURVEY.s3nw18tzxba), [1, 2, 3, 4, 5, 6, 7, 8])
        assert.deepEqual(fans(SURVEY.pot), [2, 4, 6])
        assert.deepEqual(fans(SURVEY.duct), [2, 4, 6]) // no auto
        assert.deepEqual(fans(SURVEY.cst), [0, 2, 4, 6, 7, 8])
    })

    test('racMode from 0x2cc, or 0x2cb when 0x2cc is 0 or absent', () => {
        const racMode = (raw: Record<number, number>) => new ACCaps(raw).racMode
        assert.equal(racMode(SURVEY.h09s1d), 517)
        assert.equal(racMode(SURVEY.usQ19mwze), 4)
        assert.equal(racMode(SURVEY.s3nw18tzxba), 4) // 0x2cc = 0
        assert.equal(racMode(SURVEY.duct), 4) // 0x2cc absent
        assert.equal(racMode(SURVEY.cst), 4102)
        assert.equal(racMode(SURVEY.pot), 0) // neither
        assert.ok(new ACCaps(SURVEY.cst).has('racMode', T.RAC_MODE_ENERGY_SAVE | T.RAC_MODE_AUTODRY))
        assert.ok(!new ACCaps(SURVEY.cst).has('racMode', T.RAC_MODE_AIRCLEAN))
    })

    test('the other bitmasks, H09S1D', () => {
        const caps = new ACCaps(SURVEY.h09s1d)
        assert.ok(caps.has('racMode', T.RAC_MODE_AIRCLEAN))
        assert.ok(caps.has('racMode', T.RAC_MODE_LOW_HEATING))
        assert.ok(caps.has('racSubMode', T.RAC_SUBMODE_STEP_V))
        assert.ok(!caps.has('racSubMode', T.RAC_SUBMODE_SWING_V))
        assert.ok(caps.has('racSubMode', T.RAC_SUBMODE_JET_HEAT))
        assert.ok(caps.has('reserve', T.RESERVE_TIMEBS_ONOFF))
        assert.ok(!caps.has('reserve', T.RESERVE_ONOFF_TIMER))
        assert.ok(caps.has('accumMode', T.ACCUM_MOMENTARY_OUTDOOR))
        assert.ok(caps.has('display', T.DISPLAY_RAC_88_CONTROL))
        assert.ok(caps.has('wMode', T.WMODE_AI_AIR))
        assert.ok(caps.has('racModeExt', T.RAC_MODE_EXT_ACTIVE_ENERGY_CONTROL))
        assert.ok(caps.has('racModeExt', T.RAC_MODE_EXT_WINDOW_DETECTION))
        assert.ok(caps.has('racModeExt2', T.RAC_MODE_EXT2_AIAUTODRY))
        assert.ok(caps.has('sacSubMode', T.SAC_SUBMODE_SOUND_ON_OFF))
        assert.ok(caps.has('commonFunc', T.COMMON_FUNC_GOODSLEEP))
        assert.ok(caps.has('airPolution', T.AIR_POLUTION_SENSOR_HUMID))
        assert.deepEqual(caps.autoDryFans, [2, 4, 6])
        assert.equal(caps.eepromChecksum, 20153)

        // POT: SWING_UP_DOWN only, no vane positions
        assert.ok(new ACCaps(SURVEY.pot).has('racSubMode', T.RAC_SUBMODE_SWING_V))
        assert.ok(!new ACCaps(SURVEY.pot).has('racSubMode', T.RAC_SUBMODE_STEP_V))

        const old = new ACCaps(SURVEY.dc12rtOld)
        assert.ok(!old.has('wMode', T.WMODE_AI_AIR)) // absent tags read as 0
        assert.deepEqual(old.autoDryFans, [])
    })

    test('temperature limits', () => {
        assert.deepEqual(new ACCaps(SURVEY.dc12rt).tempLimits, { cool: [18, 30], heat: [16, 30], other: [18, 30] })
        assert.deepEqual(new ACCaps(SURVEY.dc12rt).tempRange, [16, 30])
        assert.deepEqual(new ACCaps(SURVEY.pot).tempLimits, { cool: [16, 30], heat: [16, 30], other: undefined })
        assert.equal(new ACCaps(SURVEY.dc12rtOld).tempRange, undefined)
        // a range needs both ends
        assert.equal(new ACCaps({ [T.CAPS_TEMP_MIN_COOL]: 36 }).tempRange, undefined)
    })

    describe('fallbacks and overrides', () => {
        const fallback = {
            [T.CAPS_TEMP_MIN_COOL]: 36,
            [T.CAPS_TEMP_MAX_COOL]: 60,
            [T.CAPS_OP_MODES]: bits(MODES, 'cool', 'dry', 'fan_only'),
            [T.CAPS_FAN_MODES]: bits(FAN_MODES, 'low', 'medium', 'high'),
            [T.CAPS_RAC_SUBMODE]: T.RAC_SUBMODE_STEP_V,
        }

        test('a fallback fills only the missing tags', () => {
            const caps = ACCaps.decode(SURVEY.dc12rtOld, fallback)
            assert.deepEqual(caps.tempRange, [18, 30])
            assert.deepEqual(caps.modes, [COOL, DRY, FAN, HEAT, AUTO]) // reported, kept
            assert.deepEqual(caps.fans, [2, 3, 4, 5, 6, 8])
            assert.equal(caps.racSubMode, 15)
        })

        test('a fallback never replaces reported limits', () => {
            const caps = ACCaps.decode(SURVEY.pot, fallback)
            assert.deepEqual(caps.tempLimits.cool, [16, 30])
        })

        test('0 counts as missing on list tags and limits, not on bitmasks', () => {
            const caps = ACCaps.decode(
                { [T.CAPS_OP_MODES]: 0, [T.CAPS_FAN_MODES]: 0, [T.CAPS_TEMP_MIN_COOL]: 0, [T.CAPS_RAC_SUBMODE]: 0 },
                fallback,
            )
            assert.deepEqual(caps.modes, [COOL, DRY, FAN])
            assert.deepEqual(caps.fans, [2, 4, 6])
            assert.deepEqual(caps.tempRange, [18, 30])
            assert.equal(caps.racSubMode, 0) // a real "no swing"
        })

        test('no fallback for a tag: absent stays absent', () => {
            const caps = ACCaps.decode({}, {})
            assert.deepEqual(caps.modes, [])
            assert.equal(caps.racMode, 0)
        })

        test('an override replaces what the unit reports', () => {
            const caps = ACCaps.decode(SURVEY.win, fallback, { [T.CAPS_RAC_SUBMODE]: T.RAC_SUBMODE_STEP_H })
            assert.equal(caps.racSubMode, T.RAC_SUBMODE_STEP_H)
            assert.deepEqual(caps.modes, [COOL, DRY, FAN, ENERGY_SAVING])
        })

        test('the inputs are not modified', () => {
            const reported = { ...SURVEY.dc12rtOld }
            ACCaps.decode(reported, fallback, { [T.CAPS_RAC_MODE]: 0 })
            assert.deepEqual(reported, SURVEY.dc12rtOld)
        })
    })
})
