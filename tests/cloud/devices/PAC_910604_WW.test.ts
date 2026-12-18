import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/PAC_910604_WW'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'
import crc16 from '@/util/crc16'
import * as TLV from '@/util/tlv'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'PAC_910604_WW'
const META: Metadata = { modelId: MODEL_ID, modelName: 'TEST', swVersion: '1.0' }

// Real packet captures from an FQ18PADNQN (PAC_910604_WW, deviceType 401), in 0xa7 frames.
//
// Tag map (each verified by owner-operated toggles, on->off round trips):
//   0x1f7 power (0/1)            0x1f9 mode (0=cool, 1=dry)      0x1fa fan (level x 0x0101)
//   0x1fd current temp (/2)      0x1fe target temp (/2)         0x205 vertical swing (0/1)
//   0x206 horizontal swing (0=off, 1=right, 256=left, 257=both)
//   0x208 human sense (0=off, 1=direct, 2=indirect)             0x20d energy saving (0/1)
//   0x20e auto-dry enable (0/1)    0x20f air purify (0/1)       0x21a sleep timer (minutes)
//   0x225 auto-dry countdown (minutes)
//   0x236 cool power (0/1)       0x209 long power (0/1)         0x23e smart care (0/1)
//   0x23f smart guide (0/4096)
//   0x333 PM1.0  0x334 PM2.5  0x335 PM10  0x336 humidity (app cross-checked)
//   0x240 air quality grade (1=good, 4=very bad, live-captured spraying an aerosol
//   in front of the unit; 2/3 are inferred from the panel's confirmed 4-grade scale,
//   not directly captured). State-only: no write frame observed for this tag.

// The queries LG's cloud sent the unit through the bridge, and the unit's answers. The caps reply:
// 0x2c1 = 0x23 (cool, dry, AIRCLEAN), 0x2c2 = 0x15054 (fans 2 4 6, and 12 14 16), 0x2cb = 0x101b47
// (racMode: air purify, energy saving, auto dry, low heating), 0x2cd = 0 (no swing or Jet bits),
// 0x2d3 = 7 (sleep and on/off timers), 0x2d5 = 0x13, 0x2dd = 0x1be (humidity sensor), 0x2f1 = 0x201
// (mFilter), cool limits 18-30 °C, heat limits 16-30 °C.
const LG_CAPS_QUERY_HEX = '00010400000065020200027D411CB9'
const LG_VALUES_QUERY_HEX = '00010400000065020200027D422CDA'
const CAPS_HEX =
    '000004000000A702018A68B000B05023B0B0015054B0C0B101B21030B290C3B2F0101B47B340B4C7B500B55013B582B' +
    '76001BEB780B7D026B801B85024B8903CB8D020B9103CBC600201BD4FB240B6B0182118B6F0640917B5C0B61034B6600' +
    '404B5C1B61030B6600202B5C5B61034B6600202E5C9'
// The answer to LG's values query: off, cool, fan medium, 24 °C room, 26 °C setpoint, humidity 44,
// PM 8/8/8, filter 0 of 720 h, air quality good, auto dry enabled.
const VALUES_HEX =
    '000004000000A702048B8491009283918091C09300A300A3407DC07E407F90347EA004047F503082008140818080808' +
    '0C082408D8082C083008340838183C09080868086C087009F4087C38780938193C094029440948090409001D2008940' +
    '8840ACC08E808E408E0090C0CCC8CD08CD48CD902CD5A002D0D540CDC1C8C08F808FC08F40AB40AB00D1009780C49081' +
    'ED6E'
// The same values, sent in answer to LG's next (non-TLV, 0xfd) packet
const LG_FD_PACKET_HEX = '01020400000065FD0100090600000002000000464F59'
const VALUES_AFTER_FD_HEX =
    '000004000000A70204958491009283918091C09300A300A3407DC07E407F90347EA004047F503082008140818080808' +
    '0C082408D8082C083008340838183C09080868086C087009F4087C38780938193C094029440948090409001D2008940' +
    '8840ACC08E808E408E0090C0CCC8CD08CD48CD902CD5A002D0D540CDC1C8C08F808FC08F40AB40AB00D1009780C49081' +
    '1F47'

// Full state frame, power OFF (before first power-on).
//   0x1f7=0 power=OFF  0x1f9=0  0x1fa=1542(raw)  0x1fd=50  0x1fe=36
//   PM 0/0/0, humidity 57
const POWER_OFF_HEX =
    '000004000000A70204448491009283918091C09300A300A3407DC07E407F90247EA006067F50328200814081808' +
    '08080C082408D8082C083008340838183C09080868086C087009F4087C38780938193C094029440948090409000' +
    'D20089408840ACC08E808E408E0090C0CCC0CD00CD40CD9039D5A002D0D54CCDC0C8C08F808FC08F40AB40AB00D1' +
    '009780C49081A551'

// Full state frame, power ON, cool, fan medium, swings off.
//   0x1f7=1  0x1f9=0 cool  0x1fa=1028 medium  0x1fd=50 (25C)  0x1fe=52 (26C)
//   PM 8/8/10, humidity 62, power 32 W, filter 12 of 720 h
const BASE_HEX =
    '000004000000A70204F48591009280918091C09300A300A3407DC17E407F90347EA004047F50328200814081808' +
    '08080C082408D8082C083008340838183C09080868086C087009F4087C38780938193C094029440948090409001' +
    'D20089408840ACD0208E808E408E0090C0CCC8CD08CD4ACD903ED5A002D0D54CCDC1C8C08F808FC08F41AB40AB00' +
    'D1009780C4908241AD'

// Short delta frames (device notifies only changed tags):
// FAN_LOW: mode=dry, fan=514 (low), target=48 (24C)
const FAN_LOW_HEX = '000004000000A702047B0F92C17E417F90307EA00202D201C48D320C'
// AIR_QUALITY_VERY_BAD: air quality grade 1->4, live-captured spraying an aerosol
// in front of the unit; PM/overall-index tags shift in the same frame too.
const AIR_QUALITY_VERY_BAD_HEX = '000004000000A70204F80D9004CCD01DCD106ECD5091C48BFB58'
// HUMAN_AUTO: fan=2056 (auto), human sense=direct
const HUMAN_AUTO_HEX = '000004000000A70204520C92C27EA0080882018180C48A1D97'
// HUMAN_INDIRECT: human sense=indirect
const HUMAN_INDIRECT_HEX = '000004000000A70204660692C28202C484189F'
// COOLPOWER: fan=1799 (power), target=36 (18C), swings both, coolpower=1
const COOLPOWER_HEX = '000004000000A70204CD1492C27F90247EA0070781A001018D81CD48C490118313'
// LONGPOWER: fan=2313 (long power), swings off, longpower=1, coolpower=0
const LONGPOWER_HEX = '000004000000A70204D20E92C27EA00909818082418D80C48C1BE5'
// ECO_OVERRIDE: energy saving on, fan reads 0xFF04 (flag + medium level)
const ECO_OVERRIDE_HEX = '000004000000A702045F0D92C27F90347EA0FF048341C48B622A'
// Same transition observed with the bytes reversed: 0x04FF.
const ECO_OVERRIDE_REVERSED_HEX = '000004000000A702049C0A92C27EA004FF8341C4881A00'
// SLEEP: sleep timer 300 (5h)
const SLEEP_HEX = '000004000000A70204A70892C286A0012CC4862AD4'
// DRY: auto-dry countdown 25
const DRY_HEX = '000004000000A70204E205895019C4839773'
// ECO_ON / AIRCLEAN_ON / SMARTGUIDE / SWING_V / SWING_L / SWING_R / SWING_BOTH
const ECO_ON_HEX = '000004000000A702043F0C92C283418C90298CD05AC48AA44B'
const AIRCLEAN_ON_HEX = '000004000000A70204150692C283C1C48469F5'
const SMARTGUIDE_HEX = '000004000000A70204740A92C2CD4B8FE01000C48839F2'
const SWING_V_HEX = '000004000000A70204B50692C18141C484D7FC'
const SWING_L_HEX = '000004000000A70204560892C281A00100C48645C2'
const SWING_R_HEX = '000004000000A702049A0692C28181C484BD73'
const SWING_BOTH_HEX = '000004000000A70204F70892C281A00101C486C08E'
// SMARTCARE_ON: fan auto, target 25C, swings both, smartcare=1. The accompanying
// 0x25e=2 is not exposed because its precise meaning is unconfirmed.
const SMARTCARE_ON_HEX = '000004000000A70204A91492C27F90327EA0080881A001018F819782C4901142D5'
// SMARTCARE_OFF: fan medium, swings off, smartcare=0, detail=0
const SMARTCARE_OFF_HEX = '000004000000A70204B80E92C27EA0040481808F809780C48CF29B'
// Auto-dry enable, captured on the physical unit. The owner turned the setting
// off and back on; only 0x20e moves. The selectable duration is cloud-only.
const AUTODRY_OFF_HEX = '000004000000a70204c80492c28380647f'
const AUTODRY_ON_HEX = '000004000000a70204df0692c28381c484ee75'

// State frames from a second owner-operated session: each control below was toggled in the ThinQ
// app while the wire was recorded.
//   TIMER_ON_STATE: turn-on reservation set to 1h (0x21c=60)
//   TIMER_OFF_STATE: turn-off reservation set to 24h (0x21b=1440)
//   SLEEP_420_STATE: sleep timer set to 7h (0x21a=420)
//   HUMAN_DIRECT_STATE / HUMAN_INDIRECT_STATE: human sense direct (0x208=1) / indirect (2)
//   COOLPOWER_STATE: coolpower on (0x236=1)
const TIMER_ON_STATE_HEX = '000004000000a702043f0792c187103cc485187b'
const TIMER_OFF_STATE_HEX = '000004000000a70204500892c186e005a0c48640bb'
const SLEEP_420_STATE_HEX = '000004000000a70204630e92c18140818086a001a48f40c48cf807'
const HUMAN_DIRECT_STATE_HEX = '000004000000a70204720e92c17ea008ff82018341cd48c48cc406'
const HUMAN_INDIRECT_STATE_HEX =
    '000004000000a702047c2092c17ea00808820283408bc08c10008c408bc08c008c408bc08c008c40c4901daef4'
const COOLPOWER_STATE_HEX = '000004000000a70204b01492c17f90247ea0070781a0010182408d81c49011475a'

// Command frames the LG app itself sent in that session. Each control write
// below must reproduce these TLVs.
const CMD_AIRCLEAN_OFF = '010104000000650201000283c0430c' // 0x20f=0
const CMD_AIRCLEAN_ON = '010104000000650201000283c1532d' // 0x20f=1
const CMD_ECO_OFF = '01010400000065020100028340d284' // 0x20d=0
const CMD_ECO_ON = '01010400000065020100028341c2a5' // 0x20d=1
const CMD_SMARTCARE_ON = '01010400000065020100028f815e84' // 0x23e=1
const CMD_SMARTCARE_OFF = '01010400000065020100028f804ea5' // 0x23e=0
const CMD_SLEEP_420 = '010104000000650201000486a001a4b5e7' // 0x21a=420
const CMD_SLEEP_0 = '01010400000065020100028680f43d' // 0x21a=0 (cancel)
const CMD_START_60 = '010104000000650201000387103c3c2b' // 0x21c=60
const CMD_START_0 = '010104000000650201000287005684' // 0x21c=0 (cancel)
const CMD_STOP_1440 = '010104000000650201000486e005a0240a' // 0x21b=1440
const CMD_STOP_0 = '010104000000650201000286c0bcf9' // 0x21b=0 (cancel)
const CMD_HUMAN_DIRECT = '01010400000065020100028201b950' // 0x208=1
const CMD_HUMAN_INDIRECT = '010104000000650201000282028933' // 0x208=2
const CMD_HUMAN_OFF = '01010400000065020100028200a971' // 0x208=0
const CMD_COOLPOWER_ON = '01010400000065020100028d8138e6' // 0x236=1
const CMD_WIND_LONG = '01010400000065020100097e407ea009097f9034d41d' // mode 0, fan 2313, target 52
const CMD_WIND_OFF = '01010400000065020100097e407ea006067f9034650a' // mode 0, fan 1542, target 52

// Command frames for the climate entity from the first session, plus the
// per-vane horizontal swing states. 'both' (257) was seen as state only.
const CMD_COOL_HIGH_26 = '01010400000065020100097e407ea006067f9034650a' // mode 0, fan 1542, target 52
const CMD_COOL_MED_26 = '01010400000065020100097e407ea004047f9034cce1' // mode 0, fan 1028, target 52
const CMD_ON_COOL_HIGH_18 = '010104000000650201000b7dc17e407ea006067f90246e65' // power 1 + mode/fan/target
const CMD_DRY_LOW_24 = '01010400000065020100097e417ea002027f903021aa' // mode 1, fan 514, target 48
const CMD_SWING_V_ON = '01010400000065020100028141a4c7' // 0x205 = 1
const SWING_LEFT_ON_STATE_HEX = '000004000000a702041a0892c281a00100c486d0a6' // 0x206 = 256
const SWING_LEFT_OFF_STATE_HEX = '000004000000a702041e0692c28180c48478af' // 0x206 = 0
const SWING_RIGHT_ON_STATE_HEX = '000004000000a702042e0692c28181c4840943' // 0x206 = 1

/** TLVs of a captured frame, as {tag: value}. */
function frameTlvs(hexStr: string): Record<number, number> {
    const b = buf(hexStr)
    const out: Record<number, number> = {}
    for (const { t, v } of TLV.parse(b.subarray(11, 11 + b[10]))) out[t] = v
    return out
}

/** TLVs the handler put on the wire for the single frame it just sent. */
function sentTlvs(thinq: MockThinq2Device): Record<number, number> {
    assert.equal(thinq.outbox.length, 1, 'exactly one frame should be sent')
    return frameTlvs(thinq.outbox[0].toString('hex'))
}

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

/** Caps and values replies in, discovery published, then `valuesHex` as the answer to its query. */
function buildReadyDevice(t: import('node:test').TestContext, valuesHex = BASE_HEX) {
    enableMockTimers(t)
    const { ha, thinq, dev } = makeDevice()
    thinq.emit('data', buf(CAPS_HEX))
    thinq.emit('data', buf(VALUES_HEX))
    tickMockTimers(t, 600)
    thinq.emit('data', buf(valuesHex))
    thinq.resetRecorder()
    const components = ha.devices[DEVICE_ID]!.config!.components as Record<string, any>
    const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)
    const state = (comp: string) => ha.getProperty(DEVICE_ID, comp, 'state')
    return { ha, thinq, dev, components, get, state }
}

// Captures from the #122 appliance, not from the deployed FQ18PADNQN.
const A8_COOLING_HEX = // @160=1, "the compressor is running"
    '000004000000A8670301FF0B0101035601010000040000000000000000000001003C350000000000000000000100000B' +
    'B80BB801000500000000000044000000000100000100003C0001000000001800000202010156142D1E00320000000000' +
    '00000000006100001919000226024E023A000002E4030702F8000099009A180000000005250004800005D300020F4618' +
    '4646009F080015021702180000000000010004000026170002EE000000014B51CA3735CE000055093209F00420036C00' +
    '0000000101010100FF000000000000000000000000006400DE0003DE3900030186018601000000010000000012010000' +
    '000000000ACE000100030000000A00005600024D00335F00000000000000000000000000000000000A0A3300FFFFFF00' +
    '020000000000000000000000000000000530AD'
const A8_STOPPED_HEX = // @160=0, "it seems to have stopped", 0 W metered at the outdoor unit
    '000004000000A8666501FF0B0101655801010000040000000000000000000001003C350000000000000000000100000B' +
    'B80BB801000500000000000044000000000100000100003C0001000000001800000202010156142D1E00320000000000' +
    '00000000006100001919000226024E023A0000022B0253023F0000900091180000000005250004800005D300000A2800' +
    '00000000000016020000000000000000000005002800000002EE000000004B5FCB0035D3000000098209F00458036C00' +
    '00000001010100001C000000000000000000000000006400E20001CC050000012C012C00000000010000000012010000' +
    '000000000ACE000100030000000A00005700026C0003F0000000000000000000000000000000000004033300FFFFFF00' +
    '02000000000000000000000000000000051BA1'

function enableExperimentalPAC(t: import('node:test').TestContext) {
    const key = 'RETHINK_EXPERIMENTAL_PAC_DEVICE'
    const previous = process.env[key]
    process.env[key] = DEVICE_ID
    t.after(() => {
        if (previous === undefined) delete process.env[key]
        else process.env[key] = previous
    })
}

describe(MODEL_ID, () => {
    test('every captured frame has a valid envelope length and CRC', () => {
        for (const frame of [
            LG_CAPS_QUERY_HEX,
            LG_VALUES_QUERY_HEX,
            CAPS_HEX,
            VALUES_HEX,
            LG_FD_PACKET_HEX,
            VALUES_AFTER_FD_HEX,
            POWER_OFF_HEX,
            BASE_HEX,
            FAN_LOW_HEX,
            AIR_QUALITY_VERY_BAD_HEX,
            HUMAN_AUTO_HEX,
            HUMAN_INDIRECT_HEX,
            COOLPOWER_HEX,
            LONGPOWER_HEX,
            ECO_OVERRIDE_HEX,
            ECO_OVERRIDE_REVERSED_HEX,
            SLEEP_HEX,
            DRY_HEX,
            ECO_ON_HEX,
            AIRCLEAN_ON_HEX,
            SMARTGUIDE_HEX,
            SWING_V_HEX,
            SWING_L_HEX,
            SWING_R_HEX,
            SWING_BOTH_HEX,
            SMARTCARE_ON_HEX,
            SMARTCARE_OFF_HEX,
            AUTODRY_OFF_HEX,
            AUTODRY_ON_HEX,
            TIMER_ON_STATE_HEX,
            TIMER_OFF_STATE_HEX,
            SLEEP_420_STATE_HEX,
            HUMAN_DIRECT_STATE_HEX,
            HUMAN_INDIRECT_STATE_HEX,
            COOLPOWER_STATE_HEX,
            CMD_AIRCLEAN_OFF,
            CMD_AIRCLEAN_ON,
            CMD_ECO_OFF,
            CMD_ECO_ON,
            CMD_SMARTCARE_ON,
            CMD_SMARTCARE_OFF,
            CMD_SLEEP_420,
            CMD_SLEEP_0,
            CMD_START_60,
            CMD_START_0,
            CMD_STOP_1440,
            CMD_STOP_0,
            CMD_HUMAN_DIRECT,
            CMD_HUMAN_INDIRECT,
            CMD_HUMAN_OFF,
            CMD_COOLPOWER_ON,
            CMD_WIND_LONG,
            CMD_WIND_OFF,
            CMD_COOL_MED_26,
            CMD_ON_COOL_HIGH_18,
            CMD_DRY_LOW_24,
            CMD_SWING_V_ON,
            SWING_LEFT_ON_STATE_HEX,
            SWING_LEFT_OFF_STATE_HEX,
            SWING_RIGHT_ON_STATE_HEX,
        ]) {
            const packet = buf(frame)
            assert.equal(packet.length, packet[10] + 13, frame)
            assert.equal(crc16(packet.subarray(2)), 0, frame)
        }
    })

    test("sends LG's caps query, then LG's values query once the caps reply arrives", (t) => {
        enableMockTimers(t)
        const { thinq, dev } = makeDevice()
        assert.deepEqual(
            thinq.outbox.map((b) => hex(b)),
            [LG_CAPS_QUERY_HEX],
        )
        thinq.resetRecorder()
        thinq.emit('data', buf(CAPS_HEX))
        assert.deepEqual(
            thinq.outbox.map((b) => hex(b)),
            [LG_VALUES_QUERY_HEX],
        )
        dev.drop()
    })

    test('publishes discovery once the caps and values replies are in', (t) => {
        enableMockTimers(t)
        const { ha, thinq, dev } = makeDevice()
        thinq.emit('data', buf(CAPS_HEX))
        thinq.emit('data', buf(VALUES_HEX))
        tickMockTimers(t, 600)
        assert.ok(ha.devices[DEVICE_ID]?.config)
        // and queries the values again, to publish them through the new fields
        assert.equal(hex(thinq.outbox[thinq.outbox.length - 1]), LG_VALUES_QUERY_HEX)
        thinq.emit('data', buf(VALUES_AFTER_FD_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'mode_state'), 'off')
        dev.drop()
    })

    test('sends no periodic refresh queries, since the unit reports its changes itself', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t)
        assert.equal(get('mode_state'), 'cool')
        dev.start()
        tickMockTimers(t, 16 * 60 * 1000)
        assert.deepEqual(thinq.outbox, [])
        dev.drop()
    })

    test('modes, fan speeds, setpoint range and features from the caps', (t) => {
        const { components, dev } = buildReadyDevice(t)
        const climate = components.climate
        assert.deepEqual(climate.modes, ['off', 'cool', 'dry'])
        assert.deepEqual(climate.fan_modes, ['low', 'medium', 'high', 'power', 'auto', 'long power'])
        // the heat limits the unit also reports do not apply: it has no heating
        assert.equal(climate.min_temp, 18)
        assert.equal(climate.max_temp, 30)
        assert.equal(climate.temp_step, 1)
        assert.deepEqual(climate.swing_modes, ['on', 'off'])
        assert.deepEqual(climate.swing_horizontal_modes, ['off', 'right', 'left', 'both'])
        assert.equal(climate.current_humidity_topic, '$this/climate-current_humidity')
        // racMode advertises Low heating
        assert.equal(components.lowheating, undefined)
        // counted up here, see filterused
        assert.equal(components.filterremaining, undefined)
        assert.equal(components.sleeptimer.max, 7)
        assert.equal(components.autodryremain.unit_of_measurement, 'min')
        assert.deepEqual(components.wind_mode.options, ['off', 'cool power', 'long power'])
        assert.deepEqual(components.human_sense.options, ['off', 'direct', 'indirect'])
        assert.deepEqual(components.air_quality.options, ['good', 'moderate', 'bad', 'very bad'])
        dev.drop()
    })

    test('values in the reply to the values query', (t) => {
        const { dev, get, state } = buildReadyDevice(t, VALUES_HEX)
        assert.equal(get('mode_state'), 'off')
        assert.equal(get('fan_mode_state'), 'medium')
        assert.equal(get('current_temperature'), 24)
        assert.equal(get('temperature_state'), 26)
        assert.equal(get('current_humidity'), 44)
        assert.equal(state('humidity'), 44)
        assert.equal(state('pm1'), 8)
        assert.equal(state('pm25'), 8)
        assert.equal(state('pm10'), 8)
        assert.equal(state('air_quality'), 'good')
        assert.equal(state('filterused'), 0)
        assert.equal(state('filterlife'), 720)
        assert.equal(state('autodry'), 'ON')
        assert.equal(state('energy_current'), 0)
        assert.equal(state('error'), 0)
        assert.equal(state('wind_mode'), 'off')
        assert.equal(state('human_sense'), 'off')
        dev.drop()
    })

    test('base frame publishes expected state', (t) => {
        const { dev, get, state } = buildReadyDevice(t)
        assert.equal(get('current_temperature'), 25) // 50 / 2
        assert.equal(get('current_humidity'), 62)
        assert.equal(get('temperature_state'), 26) // 52 / 2
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('fan_mode_state'), 'medium') // 1028
        assert.equal(state('pm1'), 8)
        assert.equal(state('pm25'), 8)
        assert.equal(state('pm10'), 10)
        assert.equal(state('humidity'), 62)
        assert.equal(state('air_quality'), 'good')
        assert.equal(state('filterused'), 12)
        assert.equal(state('filterlife'), 720)
        dev.drop()
    })

    test('air quality grade decodes and is read-only', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        thinq.emit('data', buf(AIR_QUALITY_VERY_BAD_HEX))
        assert.equal(state('air_quality'), 'very bad')

        dev.setProperty('air_quality-', 'good')
        assert.equal(thinq.outbox.length, 0, 'writes must not reach the wire')
        dev.drop()
    })

    test('power-off frame reports off', (t) => {
        const { dev, get } = buildReadyDevice(t, POWER_OFF_HEX)
        assert.equal(get('mode_state'), 'off')
        assert.equal(get('fan_mode_state'), 'high') // 1542
        dev.drop()
    })

    test('fan levels decode (low/auto/power/long power)', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t)
        thinq.emit('data', buf(FAN_LOW_HEX))
        assert.equal(get('fan_mode_state'), 'low') // 514
        assert.equal(get('mode_state'), 'dry') // 0x1f9=1
        assert.equal(get('temperature_state'), 24) // 48 / 2
        thinq.emit('data', buf(HUMAN_AUTO_HEX))
        assert.equal(get('fan_mode_state'), 'auto') // 2056
        thinq.emit('data', buf(COOLPOWER_HEX))
        assert.equal(get('fan_mode_state'), 'power') // 1799
        assert.equal(get('temperature_state'), 18) // 36 / 2
        thinq.emit('data', buf(LONGPOWER_HEX))
        assert.equal(get('fan_mode_state'), 'long power') // 2313
        dev.drop()
    })

    test('the energy saving flag in one fan byte still reads the fan level', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t)
        thinq.emit('data', buf(ECO_OVERRIDE_HEX))
        // 0x1fa=0xFF04: the flag in one byte, medium level (0x04) in the other
        assert.equal(get('fan_mode_state'), 'medium')
        thinq.emit('data', buf(ECO_OVERRIDE_REVERSED_HEX))
        assert.equal(get('fan_mode_state'), 'medium')
        dev.drop()
    })

    test('swing states decode onto the climate entity', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t)
        thinq.emit('data', buf(SWING_V_HEX))
        assert.equal(get('swing_mode_state'), 'on')
        thinq.emit('data', buf(SWING_L_HEX))
        assert.equal(get('swing_horizontal_mode_state'), 'left') // 256
        thinq.emit('data', buf(SWING_R_HEX))
        assert.equal(get('swing_horizontal_mode_state'), 'right') // 1
        thinq.emit('data', buf(SWING_LEFT_ON_STATE_HEX))
        assert.equal(get('swing_horizontal_mode_state'), 'left')
        thinq.emit('data', buf(SWING_RIGHT_ON_STATE_HEX))
        assert.equal(get('swing_horizontal_mode_state'), 'right')
        thinq.emit('data', buf(SWING_BOTH_HEX))
        assert.equal(get('swing_horizontal_mode_state'), 'both') // 257
        thinq.emit('data', buf(SWING_LEFT_OFF_STATE_HEX))
        assert.equal(get('swing_horizontal_mode_state'), 'off') // 0
        dev.drop()
    })

    test('human sense states decode', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        thinq.emit('data', buf(HUMAN_AUTO_HEX))
        assert.equal(state('human_sense'), 'direct') // 1
        thinq.emit('data', buf(HUMAN_INDIRECT_HEX))
        assert.equal(state('human_sense'), 'indirect') // 2
        thinq.emit('data', buf(HUMAN_DIRECT_STATE_HEX))
        assert.equal(state('human_sense'), 'direct')
        thinq.emit('data', buf(HUMAN_INDIRECT_STATE_HEX))
        assert.equal(state('human_sense'), 'indirect')
        dev.drop()
    })

    test('function toggles decode', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        thinq.emit('data', buf(ECO_ON_HEX))
        assert.equal(state('energysave'), 'ON')
        thinq.emit('data', buf(AIRCLEAN_ON_HEX))
        assert.equal(state('airclean'), 'ON')
        thinq.emit('data', buf(SMARTGUIDE_HEX))
        assert.equal(state('smartguide'), 'ON')
        thinq.emit('data', buf(SMARTCARE_ON_HEX))
        assert.equal(state('smartcare'), 'ON') // 0x23e=1
        thinq.emit('data', buf(SMARTCARE_OFF_HEX))
        assert.equal(state('smartcare'), 'OFF')
        dev.drop()
    })

    test('timers decode minutes as hours, auto dry remaining stays in minutes', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        thinq.emit('data', buf(SLEEP_HEX))
        assert.equal(state('sleeptimer'), 5) // 300 min
        thinq.emit('data', buf(SLEEP_420_STATE_HEX))
        assert.equal(state('sleeptimer'), 7)
        thinq.emit('data', buf(TIMER_ON_STATE_HEX))
        assert.equal(state('starttimer'), 1)
        thinq.emit('data', buf(TIMER_OFF_STATE_HEX))
        assert.equal(state('stoptimer'), 24)
        thinq.emit('data', buf(DRY_HEX))
        assert.equal(state('autodryremain'), 25)
        dev.drop()
    })

    test('reports active auto drying separately from the enabled setting', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t, VALUES_HEX)
        assert.equal(state('autodry'), 'ON')
        assert.equal(state('autodryrunning'), 'OFF')
        thinq.emit('data', buf(DRY_HEX))
        assert.equal(state('autodryrunning'), 'ON')
        assert.equal(state('autodryremain'), 25)
        thinq.emit('data', buf(VALUES_HEX))
        assert.equal(state('autodryrunning'), 'OFF')
        assert.equal(state('autodry'), 'ON')
        assert.equal(thinq.outbox.length, 0)
        dev.drop()
    })

    test('experimental PAC controls are opt-in even when the appliance reports their tags', (t) => {
        const { dev, components, state } = buildReadyDevice(t, VALUES_HEX)
        dev.processTLV([{ t: 0x2a2, v: 1 }])
        assert.equal(components.uvnano, undefined)
        assert.equal(state('uvnano'), undefined)
        dev.drop()
    })

    test('opted-in PAC controls require supported reads and use the reference write encodings', (t) => {
        enableExperimentalPAC(t)
        const { dev, thinq, components, state } = buildReadyDevice(t, VALUES_HEX)
        assert.equal(components.uvnano, undefined)
        dev.processTLV([{ t: 0x2a2, v: 255 }])
        assert.equal(components.uvnano, undefined)
        const cases = [
            [0x2a2, 0, 'uvnano', 'ON', 1],
            [0x29d, 0, 'quiet', 'ON', 1],
            [0x3a9, 0, 'childlock', 'ON', 1],
            [0x1be, 0, 'spacefit', 'ON', 1],
            [0x2a8, 1, 'onesidewind', 'right', 2],
            [0x337, 1, 'humiditydisplay', 'while running', 0],
            [0x1f2, 2, 'autodrylevel', '5', 6],
            [0x1fb, 1, 'tempstep', '0.5', 0],
            [0x3a2, 0, 'hxclean', 'ON', 1],
            [0x165, 2, 'allclean', 'ON', 100],
        ] as const
        dev.processTLV(cases.map(([tag, value]) => ({ t: tag, v: value })))
        assert.equal(thinq.outbox.length, 0)
        assert.equal(state('uvnano'), 'OFF')
        assert.equal(state('allclean'), 'ON')
        assert.equal(state('autodrylevel'), '1')
        assert.equal(state('humiditydisplay'), 'always')
        for (const [tag, , entity, command, value] of cases) {
            assert.equal(components[entity].enabled_by_default, true)
            dev.setProperty(entity + '-', 'not a command')
            assert.equal(thinq.outbox.length, 0)
            dev.setProperty(entity + '-', command)
            assert.equal(thinq.outbox.length, 1)
            assert.equal(frameTlvs(hex(thinq.outbox[0]))[tag], value)
            if (tag === 0x1fb) assert.equal(frameTlvs(hex(thinq.outbox[0]))[0x1fc], 0)
            thinq.resetRecorder()
        }
        assert.equal(components.climate.temp_step, 1)
        dev.processTLV([{ t: 0x1fb, v: 0 }])
        assert.equal(
            dev.config?.components.climate &&
                'temp_step' in dev.config.components.climate &&
                dev.config.components.climate.temp_step,
            0.5,
        )
        dev.drop()
    })

    test('experimental auto dry cancellation writes only while the reported countdown is active', (t) => {
        enableExperimentalPAC(t)
        const { dev, thinq, state, components } = buildReadyDevice(t, VALUES_HEX)
        assert.equal(components.autodrycancel.enabled_by_default, true)
        dev.setProperty('autodrycancel', 'PRESS')
        assert.equal(thinq.outbox.length, 0)
        thinq.emit('data', buf(DRY_HEX))
        dev.setProperty('autodrycancel', 'PRESS')
        assert.equal(thinq.outbox.length, 1)
        assert.equal(frameTlvs(hex(thinq.outbox[0]))[0x225], 0)
        assert.equal(state('autodryremain'), 25)
        dev.drop()
    })

    test('experimental compressor action follows only valid 0xA8 reports and clears on power-up', (t) => {
        enableExperimentalPAC(t)
        const { dev, thinq, get } = buildReadyDevice(t, VALUES_HEX)
        assert.equal(get('action'), 'off')
        dev.processTLV([
            { t: 0x1f7, v: 1 },
            { t: 0x1f9, v: 0 },
        ])
        assert.notEqual(get('action'), 'cooling')
        thinq.emit('data', buf(A8_COOLING_HEX))
        assert.equal(get('action'), 'cooling')
        const damaged = buf(A8_STOPPED_HEX)
        damaged[160] ^= 1
        thinq.emit('data', damaged)
        assert.equal(get('action'), 'cooling')
        thinq.emit('data', buf(A8_STOPPED_HEX))
        assert.equal(get('action'), 'idle')
        dev.processTLV([{ t: 0x1f7, v: 0 }])
        assert.equal(get('action'), 'off')
        dev.processTLV([{ t: 0x1f7, v: 1 }])
        assert.notEqual(get('action'), 'idle')
        assert.equal(thinq.outbox.length, 0)
        dev.drop()
    })

    test('wind mode derives from both power tags', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        assert.equal(state('wind_mode'), 'off')
        thinq.emit('data', buf(COOLPOWER_STATE_HEX))
        assert.equal(state('wind_mode'), 'cool power')
        thinq.emit('data', buf(LONGPOWER_HEX))
        assert.equal(state('wind_mode'), 'long power')
        dev.drop()
    })

    test('switch writes reproduce the captured app frames', (t) => {
        for (const [comp, on, off] of [
            ['airclean', CMD_AIRCLEAN_ON, CMD_AIRCLEAN_OFF],
            ['energysave', CMD_ECO_ON, CMD_ECO_OFF],
            ['smartcare', CMD_SMARTCARE_ON, CMD_SMARTCARE_OFF],
        ] as const) {
            const { thinq, dev } = buildReadyDevice(t)
            dev.setProperty(comp + '-', 'ON')
            assert.deepEqual(sentTlvs(thinq), frameTlvs(on), comp)
            thinq.resetRecorder()
            dev.setProperty(comp + '-', 'OFF')
            assert.deepEqual(sentTlvs(thinq), frameTlvs(off), comp)
            dev.drop()
            t.mock.timers.reset()
        }
    })

    test('human sense select writes reproduce the captured app frames', (t) => {
        const { thinq, dev } = buildReadyDevice(t)
        for (const [val, cmd] of [
            ['direct', CMD_HUMAN_DIRECT],
            ['indirect', CMD_HUMAN_INDIRECT],
            ['off', CMD_HUMAN_OFF],
        ] as const) {
            dev.setProperty('human_sense-', val)
            assert.deepEqual(sentTlvs(thinq), frameTlvs(cmd), val)
            thinq.resetRecorder()
        }
        dev.drop()
    })

    test('timer number writes reproduce the captured app frames', (t) => {
        const { thinq, dev } = buildReadyDevice(t)
        for (const [comp, val, cmd] of [
            ['sleeptimer', '7', CMD_SLEEP_420],
            ['sleeptimer', '0', CMD_SLEEP_0],
            ['starttimer', '1', CMD_START_60],
            ['starttimer', '0', CMD_START_0],
            ['stoptimer', '24', CMD_STOP_1440],
            ['stoptimer', '0', CMD_STOP_0],
        ] as const) {
            dev.setProperty(comp + '-', val)
            assert.deepEqual(sentTlvs(thinq), frameTlvs(cmd), `${comp}=${val}`)
            thinq.resetRecorder()
        }
        dev.drop()
    })

    test('wind mode writes reproduce the captured app frames', (t) => {
        // BASE is cool / medium / 26C, matching the capture session state,
        // so the bundles must come out identical.
        const { thinq, dev } = buildReadyDevice(t)
        dev.setProperty('wind_mode-', 'cool power')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_COOLPOWER_ON))
        thinq.resetRecorder()
        dev.setProperty('wind_mode-', 'long power')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_WIND_LONG))
        thinq.resetRecorder()
        dev.setProperty('wind_mode-', 'off')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_WIND_OFF))
        dev.drop()
    })

    test('climate writes reproduce the frames the app itself sent', (t) => {
        // A mode write repeats the fan and setpoint the appliance currently
        // holds; the base frame is cool / medium / 26C, matching this capture.
        let { thinq, dev } = buildReadyDevice(t)
        dev.setProperty('climate-mode', 'cool')
        assert.deepEqual(sentTlvs(thinq), { ...frameTlvs(CMD_COOL_MED_26), 0x1f7: 1 }, 'power is attached as well')
        dev.drop()
        t.mock.timers.reset()

        // Selecting high reproduces the other captured cool/26C frame.
        ;({ thinq, dev } = buildReadyDevice(t))
        dev.setProperty('climate-fan_mode', 'high')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_COOL_HIGH_26), 'fan is duplicated across both bytes')
        dev.drop()
        t.mock.timers.reset()

        // Dry / low / 24C.
        ;({ thinq, dev } = buildReadyDevice(t))
        dev.setProperty('climate-mode', 'dry')
        dev.setProperty('climate-fan_mode', 'low')
        thinq.resetRecorder()
        dev.setProperty('climate-temperature', '24')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_DRY_LOW_24), '24C is written as raw 48')
        dev.drop()
    })

    test('power on restores mode, fan and setpoint in one frame; off sends power alone', (t) => {
        const { thinq, dev } = buildReadyDevice(t)
        dev.setProperty('climate-fan_mode', 'high')
        dev.setProperty('climate-temperature', '18')
        thinq.resetRecorder()

        dev.setProperty('climate-power', 'ON')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_ON_COOL_HIGH_18))

        thinq.resetRecorder()
        dev.setProperty('climate-power', 'OFF')
        assert.deepEqual(sentTlvs(thinq), { 0x1f7: 0 })
        dev.drop()
    })

    test("HA's 'off' climate mode powers the unit down instead of writing a wire mode", (t) => {
        const { thinq, dev } = buildReadyDevice(t)
        dev.setProperty('climate-mode', 'off')
        assert.deepEqual(sentTlvs(thinq), { 0x1f7: 0 })
        dev.drop()
    })

    test('swing writes reproduce the captured vertical frame; horizontal writes echo the driven states', (t) => {
        const { thinq, dev } = buildReadyDevice(t)
        dev.setProperty('climate-swing_mode', 'on')
        assert.deepEqual(sentTlvs(thinq), frameTlvs(CMD_SWING_V_ON))
        thinq.resetRecorder()

        // Each vane was driven separately on the unit; the writes echo those
        // resulting state values ('both' was seen as state only).
        for (const [value, expected] of [
            ['left', frameTlvs(SWING_LEFT_ON_STATE_HEX)[0x206]],
            ['off', frameTlvs(SWING_LEFT_OFF_STATE_HEX)[0x206]],
            ['right', frameTlvs(SWING_RIGHT_ON_STATE_HEX)[0x206]],
            ['both', frameTlvs(SWING_BOTH_HEX)[0x206]],
        ] as const) {
            dev.setProperty('climate-swing_horizontal_mode', value)
            assert.deepEqual(sentTlvs(thinq), { 0x206: expected }, `swing_horizontal_mode=${value}`)
            thinq.resetRecorder()
        }
        dev.drop()
    })

    test('power is published in watts as reported, without the wall units correction', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        // readings this low occur while running, and would go negative
        assert.equal(state('energy_current'), 32)
        dev.processKeyValue(0x2b3, 578)
        assert.equal(state('energy_current'), 578)
        thinq.emit('data', buf(POWER_OFF_HEX))
        assert.equal(state('energy_current'), 0)
        dev.drop()
    })

    test('auto-dry enable state round trips on the owner-captured frames', (t) => {
        const { thinq, dev, state } = buildReadyDevice(t)
        thinq.emit('data', buf(AUTODRY_OFF_HEX))
        assert.equal(state('autodry'), 'OFF')
        thinq.emit('data', buf(AUTODRY_ON_HEX))
        assert.equal(state('autodry'), 'ON')
        assert.equal(thinq.outbox.length, 0)
        dev.drop()
    })
})
