import { describe, test, TestContext } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/RAC_056905_WW'
import type { Metadata } from '@/cloud/thinq'
import * as TLV from '@/util/tlv'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'RAC_056905_WW', modelName: 'TEST', swVersion: '1.0' }

// Real captures from a cooling-only unit (#340): opMode (0x2c1) = 0xf, cool dry fan AI, no Auto
const CAPS_RESPONSE_HEX =
    '0000040000008702011159B001B04FB0A0017CB85024B8903CB8D020B9103CBAD024BB103CB0C1B103B306B280B345B4C7B582' +
    'B541B543B6A04E2FB6F0690441B701B740BC40BD4FB5C0B61024B646B5C1B6102FB646B5C2B6102FB646B5C3B61030B6465722'

// Full state in AI: 0x1f9=3, 0x1fe=34 (offset 0)
const AI_VALUES_HEX =
    '000004000000870204107A7E437DC17E847F50317F9022C85064C880C8C08340838083C0868086C0870087C18F80894088408A09' +
    '8A50588A8A8C90438CD010ACD0DBCA00D540D580C900CAD077CB1099CB40CB9012CBCACC00CC90908B40BF6002D8BFC0BFA002C' +
    'DC000BE502CBE8CCC505F1B01BED05FC340C0C0C380CCC0CD00CD40900064E8'

// Notifications while stepping through the remote's modes
const NOTIFY_COOL_23_HEX = '00000400000087020427087E407F902ECAD0775D14' // 0x1f9=0, 0x1fe=46
const NOTIFY_COOL_25_HEX = '0000040000008702042E037F9032F70C' // 0x1fe=50
const NOTIFY_AI_HEX = '00000400000087020428057E437F9022BDA7' // 0x1f9=3, 0x1fe=34

const MODE = 0x1f9
const FAN = 0x1fa
const TEMP = 0x1fe

function buildDevice(t: TestContext) {
    enableMockTimers(t)
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (_id: string, prop: string, value: string) => dev.setProperty(prop, value))

    thinq.emit('data', buf(CAPS_RESPONSE_HEX))
    thinq.emit('data', buf(AI_VALUES_HEX))
    tickMockTimers(t, 6000)
    // the answer to the query sent with the config
    thinq.emit('data', buf(AI_VALUES_HEX))
    thinq.resetRecorder()
    const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)
    return { ha, thinq, dev, get }
}

/** The TLVs of each frame sent, by tag. */
const written = (thinq: MockThinq2Device) =>
    thinq.outbox.map((b) => Object.fromEntries(TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v])))

describe('RAC_056905_WW cooling-only unit, AI as auto', () => {
    test('offers auto', (t) => {
        const { ha, dev } = buildDevice(t)
        const climate = (ha.devices[DEVICE_ID]!.config!.components as Record<string, any>).climate
        assert.deepEqual(climate.modes, ['off', 'cool', 'dry', 'fan_only', 'auto'])
        dev.drop()
    })

    test('AI is published as auto, without a target temperature', (t) => {
        const { thinq, dev, get } = buildDevice(t)
        assert.equal(get('mode_state'), 'auto')
        assert.equal(get('temperature_state'), 'None')
        assert.equal(get('action'), 'None')

        thinq.emit('data', buf(NOTIFY_COOL_23_HEX))
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('temperature_state'), 23)

        thinq.emit('data', buf(NOTIFY_AI_HEX))
        assert.equal(get('mode_state'), 'auto')
        assert.equal(get('temperature_state'), 'None')
        dev.drop()
    })

    test('writing auto sends AI at offset 0', (t) => {
        const { ha, thinq, dev } = buildDevice(t)
        thinq.emit('data', buf(NOTIFY_COOL_23_HEX))
        thinq.resetRecorder()

        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'auto')
        const w = written(thinq)
        assert.equal(w.length, 1)
        assert.equal(w[0]![MODE], 3)
        assert.equal(w[0]![TEMP], 34)
        dev.drop()
    })

    test("leaving AI writes the mode's own last setpoint, not the offset", (t) => {
        const { ha, thinq, dev } = buildDevice(t)
        thinq.emit('data', buf(NOTIFY_COOL_23_HEX))
        thinq.emit('data', buf(NOTIFY_COOL_25_HEX))
        thinq.emit('data', buf(NOTIFY_AI_HEX))
        thinq.resetRecorder()

        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'cool')
        const w = written(thinq)
        assert.equal(w.length, 1)
        assert.equal(w[0]![MODE], 0)
        assert.notEqual(w[0]![FAN], undefined)
        assert.equal(w[0]![TEMP], 50)
        dev.drop()
    })

    test('leaving AI for a mode with no known setpoint falls back to 23 °C', (t) => {
        const { ha, thinq, dev } = buildDevice(t)
        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'dry')
        const w = written(thinq)
        assert.equal(w[0]![MODE], 1)
        assert.equal(w[0]![TEMP], 46)
        dev.drop()
    })

    test('a target temperature written in AI is ignored: the field is an offset there', (t) => {
        const { ha, thinq, dev } = buildDevice(t)
        ha.setProperty(DEVICE_ID, 'climate', 'temperature_command', '22')
        assert.equal(thinq.outbox.length, 0)
        dev.drop()
    })
})
