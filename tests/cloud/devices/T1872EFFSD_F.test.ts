import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import Bridge from '@/cloud/ha_bridge'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

// LG WT7800HVA top-load washer, reported as modelId T1872EFFSD_F. It sends the same 27-byte 0x20 EC
// record as the WT7300CW (T1789EFH_F), so ha_bridge aliases it to that handler. Every frame below was
// captured from a real unit, in order within each cycle.

// First cycle: Normal, cold, high spin, Turbo Wash, run to the end

const DEVICE_ID = 'test-id'
const MODEL_ID = 'T1872EFFSD_F'
const META: Metadata = { modelId: MODEL_ID, modelName: 'LG WT7800HVA', swVersion: '1.0' }

// 53 of 52 minutes left: the estimate is recalculated just after the cycle starts
const WASHING = buf(
    'AA3C20EC0019050035003401000303020000000044040000000300000064000019050034003401000303020000000044000000000300000064003EBB',
)
const RINSING = buf(
    'AA3C20EC00190500230034010003030200000000440000000003000000640000190600230034010000030200000000440000000005000000640011BB',
)
const SPINNING = buf(
    'AA3C20EC001907000B00340100000300000000004400000000060000006400001907000A0034010000030000000000440000000006000000640046BB',
)
// short 0x72 frame, sent just before the cycle ends; not decoded
const PRE_END = buf('AA09207200000010BB')
const END = buf(
    'AA3C20EC001907000100340100000300000000004400000000060000006400001908000000340100000300000000004000000002070000006400AABB',
)
const HEARTBEAT = buf('AA0720D8219FBB')
// settings echo right after the cycle ends; carries a stale 58-minute record, must not be decoded
const SETTINGS_ECHO = buf('AA2120E20319030101003A01000303020000000040000000020100000064008DBB')
const POWERED_OFF = buf(
    'AA3C20EC001908000000340100000300000000004000000002070000006400001900000000340000000000000000004000000002080000006400A6BB',
)

// Second cycle: power on, Turbo Wash off and Extra Rinse on, start, pause, resume
const POWER_ON = buf(
    'AA3C20EC001900000000340000000000000000004000000002080000006400001901000000000000000000000000000080000000000000006400BEBB',
)
const TURBO_OFF_EXTRA_RINSE = buf(
    'AA3C20EC0019010101003A0100030302000000004000000000000000006400001901011200391900030204020000000011000000000000006400A1BB',
)
const STARTED = buf(
    'AA3C20EC001901011300391900030202020000000011000000000000006400001903011300391900030202020000000011000000010000006400A4BB',
)
const LID_LOCKED = buf(
    'AA3C20EC001903011300391900030202020000000011000000010000006400001903011300391900030202020000000411000000010000006400ADBB',
)
const PAUSED = buf(
    'AA3C20EC001903011300391900030202020000000411000000010000006400001902011300391900030202020000000411000000030000006400A8BB',
)
const PAUSED_LID_UNLOCKED = buf(
    'AA3C20EC001902011300391900030202020000000411000000030000006400001902011300391900030202020000000011000000030000006400AFBB',
)
const RESUMED = buf(
    'AA3C20EC001902011300391900030202020000000011000000030000006400001903011300391900030202020000000011000000020000006400A3BB',
)

function setup() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const bridge = new Bridge(ha.asConnection())
    bridge.newDevice(thinq)
    const props = () => ha.devices[DEVICE_ID].properties
    return { ha, thinq, bridge, props }
}

describe(MODEL_ID, () => {
    test('is routed to the WT7300CW handler by the Home Assistant bridge', () => {
        const { ha, bridge } = setup()
        assert.ok(bridge.haDevices.has(DEVICE_ID))
        assert.ok(ha.devices[DEVICE_ID].config)
    })

    test('decodes a wash cycle from start to power-off', () => {
        const { thinq, props } = setup()

        thinq.emit('data', WASHING)
        assert.equal(props().power, 'ON')
        assert.equal(props().status, 'Washing')
        assert.equal(props().remaining_time, 52)
        assert.equal(props().initial_time, 52)
        assert.equal(props().course, 'Normal')
        assert.equal(props().soil, 'Normal')
        assert.equal(props().spin, 'High')
        assert.equal(props().temp, 'Cold')
        assert.equal(props().turbo_wash, 'ON')
        assert.equal(props().door_lock, 'OFF') // locked

        thinq.emit('data', RINSING)
        assert.equal(props().status, 'Rinsing')
        assert.equal(props().remaining_time, 35)
        assert.equal(props().soil, 'Not selected')

        thinq.emit('data', SPINNING)
        assert.equal(props().status, 'Spinning')
        assert.equal(props().remaining_time, 10)
        assert.equal(props().temp, 'Not selected')

        thinq.emit('data', PRE_END)
        thinq.emit('data', END)
        assert.equal(props().status, 'End')
        assert.equal(props().remaining_time, 0)
        assert.equal(props().door_lock, 'ON') // unlocked

        thinq.emit('data', HEARTBEAT)
        thinq.emit('data', SETTINGS_ECHO)
        assert.equal(props().status, 'End')
        assert.equal(props().remaining_time, 0)

        thinq.emit('data', POWERED_OFF)
        assert.equal(props().power, 'OFF')
        assert.equal(props().status, 'Off')
        assert.equal(props().initial_time, 0)
        assert.equal(props().turbo_wash, 'OFF')
    })

    test('decodes cycle options, pause and resume', () => {
        const { thinq, props } = setup()

        thinq.emit('data', POWER_ON)
        assert.equal(props().power, 'ON')
        assert.equal(props().status, 'Standby')

        thinq.emit('data', TURBO_OFF_EXTRA_RINSE)
        assert.equal(props().turbo_wash, 'OFF')
        assert.equal(props().extra_rinse, 'ON')
        // pressing Extra Rinse on Normal switches the machine to Deep Wash, confirmed on the panel
        assert.equal(props().course, 'Deep Wash')
        assert.equal(props().remaining_time, 78) // the hour byte is set: 1:18

        thinq.emit('data', STARTED)
        assert.equal(props().status, 'Detecting')
        assert.equal(props().door_lock, 'ON') // unlocked

        thinq.emit('data', LID_LOCKED)
        assert.equal(props().door_lock, 'OFF') // locked

        thinq.emit('data', PAUSED)
        assert.equal(props().status, 'Paused')
        thinq.emit('data', PAUSED_LID_UNLOCKED)
        assert.equal(props().door_lock, 'ON')
        assert.equal(props().remaining_time, 79)

        thinq.emit('data', RESUMED)
        assert.equal(props().status, 'Detecting')
        assert.equal(props().extra_rinse, 'ON')
    })
})
