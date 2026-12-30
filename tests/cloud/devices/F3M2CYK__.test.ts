import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F3P2CYUBE__'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'F3M2CYK__'
const META: Metadata = { modelId: MODEL_ID, modelName: 'F3M2CYK__', swVersion: '2.10.119' }

// LG WM4500-class auto-dose washer (self-reports modelId "F3M2CYK__", Info.model F3M2CYU2B, deviceType 201,
// TITAN27_BIG platform). It speaks the WM4000HWA (F3P2CYUBE__) protocol, but its status record is a shorter
// 42-byte record inside a 43-byte block led by 0x29 (not the WM4000HWA's 44-byte record / 0x2b), and it
// carries the auto-dose reservoir amounts at rec[33]/rec[34]. Every other field is at the same offset.
//
// Both fixtures are REAL 0xEC frames captured live via rethink's /device WebSocket (rethink-capture) from a
// running Normal cycle, cross-checked against the LG cloud's own washerDryer snapshot in the same window
// (state, course, spin, remaining/initial time, energy, TCLCount, turboWash, remoteStart, AIDDLed,
// ezDetergentAmount=45, ezSoftenerAmount=30).

// Spinning: record B = state 0x0E (Spinning), Normal (0x2E), spin High (0x0F), temp null (0x00, nulled during
// the spin phase), remaining 9 / initial 29 min, energy 46 Wh, TCL 22, turbo+remote+AI-DD all set,
// ezDetergent 45 (0x2D) / ezSoftener 30 (0x1E).
const SPINNING = buf(
    'aa5c20ec00290000100e0f2e00000000000000000e001d001d00000c0b7102000001160402002d1e20000010000c0100290000000e0f2e000000000000000009001d002e00000e0c7102000000160402002d1e20000010000c0153bb',
)

// Cycle end: record B = state 0x10 (End), settings cleared (course/spin/soil 0), energy 69 Wh, TCL incremented
// to 23, turbo/remote/AI-DD cleared; the auto-dose reservoir amounts persist at 45 / 30.
const ENDED = buf(
    'aa5c20ec00290000000e0f2e000000000000000009001d002e00000e0c7102000000160402002d1e20000010000c0100290000000e0000000000000000000001000000450000100e7100000000170402002d1e00000000000c00debb',
)

function makeDevice(meta: Metadata = META) {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, meta)
    new DUT(ha.asConnection(), thinq, meta)
    return { ha, thinq, dev: ha.devices[DEVICE_ID] }
}

describe('F3M2CYK__', () => {
    test('decodes a running (Spinning) frame from the 0x29-marked 43-byte block', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SPINNING)
        const p = dev.properties
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Spinning')
        assert.equal(p.course, 'Normal')
        assert.equal(p.spin, 'High')
        assert.equal(p.soil, 'Not selected')
        assert.equal(p.temp, 'Not selected') // temp reports null during the spin phase
        assert.equal(p.remaining_time, 9)
        assert.equal(p.initial_time, 29)
        assert.equal(p.turbo_wash, 'ON')
        assert.equal(p.remote_start, 'ON')
        assert.equal(p.ai_dd, 'ON')
        assert.equal(p.tub_clean_count, 22)
        assert.equal(p.energy, 46)
    })

    test('exposes the auto-dose reservoir levels at rec[33]/rec[34]', () => {
        const { thinq, dev } = makeDevice()
        // the entities exist for this ezDispense variant...
        assert.ok(dev.config!.components.ez_detergent)
        assert.ok(dev.config!.components.ez_softener)
        // ...and decode to the cloud-reported amounts
        thinq.emit('data', SPINNING)
        assert.equal(dev.properties.ez_detergent, 45)
        assert.equal(dev.properties.ez_softener, 30)
    })

    test('tracks the transition to End: state, cleared options, TCL increment, persistent dose', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SPINNING)
        thinq.emit('data', ENDED)
        const p = dev.properties
        assert.equal(p.status, 'End')
        assert.equal(p.course, 'Not selected')
        assert.equal(p.turbo_wash, 'OFF')
        assert.equal(p.remote_start, 'OFF')
        assert.equal(p.ai_dd, 'OFF')
        assert.equal(p.tub_clean_count, 23) // 22 -> 23 as the cycle completed
        assert.equal(p.energy, 69)
        assert.equal(p.ez_detergent, 45) // reservoir amounts persist across the cycle
        assert.equal(p.ez_softener, 30)
    })

    test('the WM4000HWA (default variant) still uses the 0x2b/44-byte record and has no auto-dose', () => {
        // A WM4000HWA 0x2b frame must NOT decode under the F3M2CYK__ geometry, and vice versa — proving the
        // per-model marker/length gate. Here we only assert the WM4000HWA has no ez-dose entities.
        const meta: Metadata = { modelId: 'F3P2CYUBE__', modelName: 'F3P2CYUBE__', swVersion: '2.10.119' }
        const { dev } = makeDevice(meta)
        assert.equal(dev.config!.components.ez_detergent, undefined)
        assert.equal(dev.config!.components.ez_softener, undefined)
    })
})
