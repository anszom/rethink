import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import F_V8 from '@/cloud/devices/F_V8_Y___W.B_2QEUK'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = '5f7645a8-79a4-41ed-8d42-287b11c1c986'
const MODEL_ID = 'F_V__Y___W.B__QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '2.11.224' }

// Live captures from an LG WV9-1609B (F_V__Y___W.B__QEUK) running Tub Clean, 2026-11-29.
// This model uses the long AA FF framing, so the 39-byte record sits after an 11-byte header.

// 02:45:36 - plain 0xEB frame, Washing, 1h12 remaining
const SAMPLE_EB_START = buf(
    'AAFF20EB003900444B000101010027000004010C010C120003010601000000004000000101002C006400000000000000000000000000B939BB',
)

// 02:50:05 - plain 0xEB frame, 1h07 remaining, 110 Wh used
const SAMPLE_EB_LATER = buf(
    'AAFF20EB00390044930001010100270000060107010C120003010601000000004000000104002C006400000000006E000000000040001B91BB',
)

// 02:50:07 - 0x0A envelope carrying an 0xEC (previous + current) record pair
const SAMPLE_EC_ENVELOPE = buf(
    'AAFF200A0060004493000100EC004E00390044930001010100270000060107010C120003010601000000004000000104002C006400000000060107010C120003010601000000004000000104002C006400000000006E000000000040000EECBB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new F_V8(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('plain long-framed 0xEB status is decoded', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_EB_START)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.remaining_time, 72)
        assert.equal(props.initial_time, 72)
        assert.equal(props.cycles, 44)
        assert.equal(props.course, 'Drum Clean')
        assert.equal(props.temp, '60 °C')
    })

    test('remaining time and energy move with the cycle', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_EB_LATER)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.remaining_time, 67)
        assert.equal(props.energy, 110)
    })

    test('0A envelope with an 0xEC record pair is decoded', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_EC_ENVELOPE)
        assert.equal(ha.devices[DEVICE_ID].properties.course, 'Drum Clean')
    })
})
