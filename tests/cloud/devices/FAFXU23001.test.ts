import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/FAFXU23001'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'FAFXU23001'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '0.0.0' }

// All fixtures are REAL frames captured live from the appliance (WM6998HBA WashCombo, ThinQ model
// FAFXU23001) through rethink's management socket, each cross-checked against a witnessed panel
// interaction — the course sweep, the temp/spin/soil/rinse/dry toggles and the delay-start step
// through 60/90/120/150/180 minutes — not guessed from static analysis.

// Standby -> power-off as one 0xEC two-record frame on Wash & Dry: the previous record is state 1
// (Standby) with soil Normal, temp Warm, spin Extra High, dry Normal and turbo-wash on (rec[34] = 20);
// the current record is state 0 with rec[22] holding the Standby it came from.
const STANDBY_THEN_OFF = buf(
    'aaff200a0078001aba000100ec00660003100e10580300000000000000b300b30000005801006c00000001010402022d1e20000000000d38000000000000040000000000000e005800000000000000000100000000005800016c00000000010402022d1e00000000000d3800000000000004000000b567bb',
)

// Mid-drying as a single-record 0xEB frame: course Wash & Dry with dry_level Normal, state 15
// (Drying) and rec[22] = 14 (Spinning it came from), 85 min remaining, 81 Wh spent in the dry phase,
// door locked, no delay.
const DRYING = buf(
    'aaff200a004500251b000100eb00330000000e005803000000000000005500da035100580f0e6c04000000010402022d1e00000000010d3800000000000004000000df00bb',
)

// Powered off after the cycle, 0xEB frame: rec[21] = 0, rec[22] = 2 (Paused it came from), the course
// selector still holding Wash & Dry with 2 Wh on the counter.
const EB_POWER_OFF = buf(
    'aaff200a0045002a84000100eb00330000000e005800000000000000000100000002005800026c00000000020402022d1e00000000000c3c0000000000000401000018a5bb',
)

// Delay-start set to 1 h while idle on Towels, as an 0xEC frame: the current record gained rec[12]
// 0x3c (60 min, BIG-endian across rec[11:13]) and rec[39] 0x8c — bit 0x80 is the delay-set flag —
// while the previous record still shows no delay.
const DELAY_60 = buf(
    'aaff200a0078002c89000100ec00660003100e105400000000000000003300330003005401000e00000002020402022d1e00000000000c38000000000000040100000003100e10540000000000003c003300330004005401000e00000002020402022d1e00000000008c38000000000000040100001b2fbb',
)

// Door open while idle, as a short 0x03 event frame (innerLen 6) with discriminator 0x10 and value 1;
// the shut frame carries value 2.
const DOOR_OPENS = buf(
    'aaff200a0041002b1e000201030006100b020b10010105002546414658553233303031000000000000000000000102c73c7c3f01070000000000000000000c1ebb',
)
const DOOR_SHUTS = buf(
    'aaff200a0041002b21000201030006100b020b10020105002546414658553233303031000000000000000000000102c23c7c3f0107000000000000000000dd05bb',
)

// The same 0x03 frame shape with discriminator 0x11 and values 5 / 4 — power-state heartbeats, not
// door events. They must not move the door property.
const HEARTBEAT_5 = buf(
    'aaff200a004100277b000201030006110b020b11050105002546414658553233303031000000000000000000000102ca3c7c3f01070000000000000000001141bb',
)
const HEARTBEAT_4 = buf(
    'aaff200a0041002a88000201030006110b020b11040105002546414658553233303031000000000000000000000102bf3c7c3f0107000000000000000000098fbb',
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

describe('FAFXU23001', () => {
    test('the final record of a frame wins and the off record publishes only power and status', () => {
        // The base unwraps an 0xEC frame to its CURRENT record only; that record is state 0, and the
        // off path publishes nothing else because the option bytes carry no live settings when off.
        const p = feed([STANDBY_THEN_OFF])
        assert.equal(p.power, 'OFF')
        assert.equal(p.status, 'Off')
        assert.equal(p.course, undefined)
    })

    test('mid-cycle drying: state chain, countdown, energy, door lock', () => {
        const p = feed([DRYING])
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Drying')
        assert.equal(p.remaining_time, 85)
        assert.equal(p.energy, 81)
        assert.equal(p.door_lock, 'ON')
        assert.equal(p.dry_enabled, 'ON')
        assert.equal(p.delay_wash, 'OFF')
        assert.equal(p.reserve_time, 0)
    })

    test('delay-start is big-endian minutes with a flag bit, unlike the LE minute counters', () => {
        const p = feed([DELAY_60])
        assert.equal(p.delay_wash, 'ON')
        assert.equal(p.reserve_time, 60)
        assert.equal(p.course, 'Towels')
        assert.equal(p.status, 'Standby')
    })

    test('19 h of delay (1140 = 0x0474) reads big-endian across both reserve bytes', () => {
        // The 1 h frame with the current record's reserve bytes changed to 0x04 0x74; the delay flag
        // in rec[39] is unchanged.
        const BAY_19 = buf(
            'aaff200a0078002c89000100ec00660003100e105400000000000000003300330003005401000e00000002020402022d1e00000000000c38000000000000040100000003100e105400000000000474003300330004005401000e00000002020402022d1e00000000008c38000000000000040100001b2fbb',
        )
        assert.equal(feed([BAY_19]).reserve_time, 1140)
    })

    test('power-off frame reads off even with the course selector still set', () => {
        const p = feed([EB_POWER_OFF])
        assert.equal(p.power, 'OFF')
        assert.equal(p.status, 'Off')
    })

    test('door open and shut events set and clear the door', () => {
        assert.equal(feed([DOOR_OPENS]).door, 'ON')
        assert.equal(feed([DOOR_SHUTS]).door, 'OFF')
        assert.equal(feed([DOOR_OPENS, DOOR_SHUTS]).door, 'OFF')
    })

    test('the 0x03 power heartbeats (discriminator 0x11) are not door events', () => {
        const p = feed([HEARTBEAT_5, HEARTBEAT_4])
        assert.equal(p.door, undefined)
    })
})
