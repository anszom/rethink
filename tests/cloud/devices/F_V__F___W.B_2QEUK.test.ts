import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F_V__F___W.B_1QEUK'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

// LG V9WD128H2B (F_V__F___W.B_2QEUK): same 39-byte record as F_V__F___W.B_1QEUK, but wrapped in the
// 0x20/0x0a envelope. Real captures from a "Quick 14" wash (decoded as 20 °C / 400 rpm, provisioned via rethink-setup, sw 2.11.224).
const DEVICE_ID = 'test-id'
const MODEL_ID = 'F_V__F___W.B_2QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '2.11.224' }

const SAMPLE_STANDBY = buf(
    'AAFF200A0060001054000100EC004E000001000000000000000000000000000000000000000000006400000000000000000000000000000001000E000E0C000302020100000001000000000000000064000001000000000000000000006995BB',
)
const SAMPLE_WASHING = buf(
    'AAFF200A0060001088000100EC004E000006000D000E0C00030202010000000142200001010000006400000100000000000000000000000006000C000E0C00030202010000000142200001010000006400000100000000000000000000BC41BB',
)
const SAMPLE_RINSING = buf(
    'AAFF200A006000110C000100EC004E0000070009000E0C000302000100000001420000010600000064000001000022000000000000000000070008000E0C00030200010000000142000001060000006400000100002200000000000000E04CBB',
)
const SAMPLE_SPINNING = buf(
    'AAFF200A0060001187000100EC004E0000080004000E0C000002000000000000420000010700000064000001000025000000000000000000080003000E0C00000200000000000042000001070000006400000100002500000000000000F216BB',
)
const SAMPLE_END = buf(
    'AAFF200A00600011C2000100EC004E0000080001000E0C0000020000000000004200000107000000640000010000270000000000000000000A0000000E0C00000000000000000040000001080000006400000100002700000000000000C395BB',
)
const SAMPLE_OFF = buf(
    'AAFF200A00600011D4000100EC004E00000A0000000E0C000000000000000000000000010800000064000001000027000000000000000000000000000E0C000000000000000000000000000A00000064000001000027000000000000004791BB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('enveloped standby record decodes', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_STANDBY)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.power, 'ON')
        assert.equal(props.status, 'Standby')
        assert.equal(props.initial_time, 14)
        assert.equal(props.remaining_time, 14)
        assert.equal(props.error, 'OFF')
    })

    test('a full quick-wash cycle walks through the expected states', () => {
        const { ha, thinq } = makeDevice()
        const props = () => ha.devices[DEVICE_ID].properties

        thinq.emit('data', SAMPLE_WASHING)
        assert.equal(props().status, 'Washing')
        assert.equal(props().remaining_time, 12)
        assert.equal(props().course, 'Quick 14')
        assert.equal(props().temp, '20 °C')
        assert.equal(props().spin, '400 rpm')
        // flags 0x42: remote start enabled, door locked (inverted lock convention, OFF = locked)
        assert.equal(props().remote_start, 'ON')
        assert.equal(props().door_lock, 'OFF')

        thinq.emit('data', SAMPLE_RINSING)
        assert.equal(props().status, 'Rinsing')
        assert.equal(props().remaining_time, 8)

        thinq.emit('data', SAMPLE_SPINNING)
        assert.equal(props().status, 'Spinning')
        assert.equal(props().remaining_time, 3)

        thinq.emit('data', SAMPLE_END)
        assert.equal(props().status, 'End')

        thinq.emit('data', SAMPLE_OFF)
        assert.equal(props().power, 'OFF')
        assert.equal(props().status, 'Off')
        assert.equal(props().energy, 0x27)
        assert.equal(props().door_lock, 'ON')
    })
})
