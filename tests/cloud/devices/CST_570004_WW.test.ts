import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/CST_570004_WW'
import type { Metadata } from '@/cloud/thinq'
import * as TLV from '@/util/tlv'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'CST_570004_WW', modelName: 'TEST', swVersion: '1.0' }

const QUERY_REQUEST_HEX = '01010400000065020201027D425A6E'

// Captures from a CST_570004_WW (#101), in 0xa7 frames. 0x2c1 = 15: cool, dry, fan, AI. 0x2c2 = 469:
// fans 0 2 4 6 7 8. 0x2cb = 4102 (racMode): energy saving, auto dry. Limits 16-30 °C.
const CAPS_RESPONSE_HEX =
    '000004000000A702010077B00AB04FB0A001D5B0C1B103B4F0401011B710FEBB81BBC0BC41BC88BCC1B37' +
    '01FE037B381B54EB2E01006B7600120B85020B8903CB8D020B9103CBD600203B5C0B646B61030B5C1B646' +
    'B61030B5C2B646B61030B5C3B646B603B69037B6F0570004D41010BD30800400DD1020B5B010000064903' +
    'EFA05EFE0'
// Off, cool, fan high, 26 °C room, 24 °C setpoint, 0x336 = 811. Vane position 1, not swinging, auto dry
// 60 min (0x20e = 3) with 30 min remaining, display 100% (0x21f = 200), comfort cooling off.
const OFF_VALUES_HEX =
    '000004000000A7020400837DC07E407E867F50347F90307F0086808840D4C0D500C84181408180C940A38' +
    '0A3C0A400A440F540F580F5C08340838389501E83C08FC0CD40CD00CCC0CDA0032BADA01CC6ACC0AD41B54' +
    'ED56002FBD5A00960BC88D5D03CD61020C9009C40A88087D0C8AC40E9C16640668066C067006740678067C' +
    '068008F80F7407C8189501E9380D558'

// From an ARNU36GTNA4 (#129): on, cool, fan auto, 22.5 °C room, 21 °C setpoint, 0x336 = 850
const ON_VALUES_HEX =
    '000004000000a70204004b7dc17e407e887f502d7f902a7f0086808840d4c0d500c84081408180c940' +
    '8340838083c08fc0cd40cd00ccc0cda00352d56007f3d5a00960bc9089d5d03cd61020c9009c4087cb' +
    'ac40e9c1ad27'
// cool from off (#129): mode 0, power 1, fan 8, setpoint 44
const WRITE_COOL_FROM_OFF_HEX = '01010400000065020101097E407DC17E887F902C8C89'

/** A device notification carrying the given TLVs (the CRC is not checked by the device class). */
function notify(...tlv: [number, number][]) {
    const body = Buffer.from(TLV.build(tlv.map(([t, v]) => ({ t, v }))))
    return Buffer.concat([Buffer.from([0, 0, 4, 0, 0, 0, 0xa7, 2, 4, 0, body.length]), body, Buffer.from([0, 0])])
}

/** The TLVs of every frame sent to the unit, one array per frame. */
const sentTLV = (thinq: MockThinq2Device) =>
    thinq.outbox.map((b) => TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v]))

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id: string, prop: string, value: string) => dev.setProperty(prop, value))
    return { ha, thinq, dev }
}

function buildReadyDevice(t: import('node:test').TestContext, valuesHex: string) {
    enableMockTimers(t)
    const { ha, thinq, dev } = makeDevice()
    thinq.emit('data', buf(CAPS_RESPONSE_HEX))
    thinq.emit('data', buf(valuesHex))
    tickMockTimers(t, 6000)
    // the answer to the query sent with the config
    thinq.emit('data', buf(valuesHex))
    thinq.resetRecorder()
    const components = ha.devices[DEVICE_ID]!.config!.components as Record<string, any>
    const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)
    return { ha, thinq, dev, components, get }
}

describe('CST_570004_WW', () => {
    test('queries the values once the 0xa7 caps reply arrives', (t) => {
        enableMockTimers(t)
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        thinq.emit('data', buf(CAPS_RESPONSE_HEX))
        assert.deepEqual(
            thinq.outbox.map((b) => hex(b)),
            [QUERY_REQUEST_HEX],
        )
        dev.drop()
    })

    test('modes, fan speeds, setpoint range and features', (t) => {
        const { components, dev } = buildReadyDevice(t, OFF_VALUES_HEX)
        const climate = components.climate
        assert.deepEqual(climate.modes, ['off', 'cool', 'dry', 'fan_only', 'auto'])
        assert.deepEqual(climate.fan_modes, ['super-low', 'low', 'medium', 'high', 'power', 'auto'])
        assert.equal(climate.min_temp, 16)
        assert.equal(climate.max_temp, 30)
        assert.deepEqual(climate.swing_modes, ['1', '2', '3', '4', '5', '6', 'on'])
        assert.deepEqual(climate.swing_horizontal_modes, ['on', 'off'])
        assert.equal(climate.swing_v_on_command_topic, undefined)
        // advertised in 0x2cd, not offered by the app
        assert.equal(components.jet, undefined)
        assert.equal(components.autodryfan, undefined)
        assert.equal(components.sleeptimer.max, 8)
        assert.deepEqual(components.autodrysetting.options, ['off', '10 min', '30 min', '60 min', 'auto clean+'])
        assert.equal(components.autodryremain.unit_of_measurement, 'min')
        assert.deepEqual(components.display.options, ['off', '50%', '100%'])
        assert.equal(components.comfortcooling.platform, 'switch')
        assert.ok(components.energysave)
        dev.drop()
    })

    test('values of a unit that is off', (t) => {
        const { ha, dev, get } = buildReadyDevice(t, OFF_VALUES_HEX)
        const state = (comp: string) => ha.getProperty(DEVICE_ID, comp, 'state')
        assert.equal(get('mode_state'), 'off')
        assert.equal(get('fan_mode_state'), 'high')
        assert.equal(get('current_temperature'), 26)
        assert.equal(get('temperature_state'), 24)
        assert.equal(get('current_humidity'), 81.1)
        assert.equal(state('humidity'), 81.1)
        assert.equal(get('swing_mode_state'), '1')
        assert.equal(get('swing_horizontal_mode_state'), 'off')
        assert.equal(state('autodrysetting'), '60 min')
        assert.equal(state('autodryremain'), 30)
        assert.equal(state('display'), '100%')
        assert.equal(state('comfortcooling'), 'OFF')
        dev.drop()
    })

    test('values of a running unit', (t) => {
        const { dev, get } = buildReadyDevice(t, ON_VALUES_HEX)
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('fan_mode_state'), 'auto')
        assert.equal(get('current_temperature'), 22.5)
        assert.equal(get('temperature_state'), 21)
        assert.equal(get('current_humidity'), 85)
        dev.drop()
    })

    test('vertical swing on reads as on, whatever the position', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t, OFF_VALUES_HEX)
        thinq.emit('data', notify([0x205, 1]))
        assert.equal(get('swing_mode_state'), 'on')
        thinq.emit('data', notify([0x205, 0], [0x321, 4]))
        assert.equal(get('swing_mode_state'), '4')
        dev.drop()
    })

    // the values are the ones the ThinQ app sent for the same controls
    for (const [comp, topic, value, tlv] of [
        ['climate', 'fan_mode_command', 'super-low', [0x1fa, 1]],
        ['climate', 'fan_mode_command', 'power', [0x1fa, 7]],
        ['climate', 'swing_mode_command', 'on', [0x205, 1]],
        ['climate', 'swing_horizontal_mode_command', 'on', [0x206, 1]],
        ['autodrysetting', 'command', '10 min', [0x20e, 1]],
        ['autodrysetting', 'command', 'auto clean+', [0x20e, 255]],
        ['display', 'command', 'off', [0x21f, 100]],
        ['display', 'command', '50%', [0x21f, 150]],
        ['energysave', 'command', 'ON', [0x20d, 1]],
        ['comfortcooling', 'command', 'ON', [0x23f, 1]],
        ['sleeptimer', 'command', '5', [0x21a, 300]],
    ] as const) {
        test(`${comp} ${value} writes 0x${tlv[0].toString(16)} = ${tlv[1]}`, (t) => {
            const { ha, thinq, dev } = buildReadyDevice(t, ON_VALUES_HEX)
            ha.setProperty(DEVICE_ID, comp, topic, value)
            assert.deepEqual(sentTLV(thinq)[0]![0], tlv)
            dev.drop()
        })
    }

    test('a vane position also stops the swing', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, ON_VALUES_HEX)
        ha.setProperty(DEVICE_ID, 'climate', 'swing_mode_command', '2')
        assert.deepEqual(sentTLV(thinq), [
            [
                [0x321, 2],
                [0x205, 0],
            ],
        ])
        dev.drop()
    })

    test('auto is AI, entered at offset 0 as on the wall units', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, ON_VALUES_HEX)
        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'auto')
        const w = Object.fromEntries(sentTLV(thinq)[0]!)
        assert.equal(w[0x1f9], 3)
        // the app: offsets +1 and -2 as 36 and 30
        assert.equal(w[0x1fe], 34)
        dev.drop()
    })

    test('a mode write switches the unit on', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, ON_VALUES_HEX)
        dev.raw_clip_state[0x1f7] = 0
        dev.raw_clip_state[0x1fe] = 44
        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'cool')
        assert.deepEqual(
            thinq.outbox.map((b) => hex(b)),
            [WRITE_COOL_FROM_OFF_HEX],
        )
        dev.drop()
    })
})
