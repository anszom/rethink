import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/V_V__Y___W.B_2QEUK'
import Base from '@/cloud/devices/F_V8_Y___W.B_2QEUK'
import AABBDevice from '@/cloud/devices/aabb_device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'V_V__Y___W.B_2QEUK', modelName: 'V_V__Y___W.B_2QEUK', swVersion: '2.11.207' }

// The status answer captured from an F4X1009NWB right after provisioning: powered on, idle, no course selected
const STANDBY = buf(
    'AAFF200A00390008FE000100EB002700000100000000000000000000000000000000000000002F00880000000000000000000000000015AEBB',
)

// The status answer captured two minutes into a Quick 30 wash
const WASHING = buf(
    'AAFF200A00390009A6000100EB0027000006001C001E220003050201000000004000000101002F0088000002000001000000000000003CCEBB',
)

function makeDevice(cls: typeof Base) {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    new cls(ha.asConnection(), thinq, META)
    return { ha, thinq }
}

describe('V_V__Y___W.B_2QEUK', () => {
    test('the enveloped status is decoded', () => {
        const { ha, thinq } = makeDevice(DUT)
        thinq.emit('data', STANDBY)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Standby')
    })

    test('a running wash is decoded', () => {
        const { ha, thinq } = makeDevice(DUT)
        thinq.emit('data', WASHING)
        const p = ha.devices[DEVICE_ID].properties
        assert.equal(p.status, 'Washing')
        assert.equal(p.course, 'Quick 30')
        assert.equal(p.initial_time, 30)
        assert.equal(p.remaining_time, 28)
        assert.equal(p.door_lock, 'OFF') // device_class lock: OFF is locked
    })

    test('the enveloped record decodes like the bare F_V8_Y___W.B_2QEUK record', () => {
        // 0x20 0a [len16] [seq16] 00 00 00 EB [inner len16] [record] [checksum]
        const record = AABBDevice.unframe(STANDBY)!.subarray(13, 13 + 39)
        const bare = AABBDevice.frame(Buffer.concat([Buffer.from([0x20, 0xeb]), record]))

        const a = makeDevice(Base)
        a.thinq.emit('data', bare)
        const b = makeDevice(DUT)
        b.thinq.emit('data', STANDBY)
        assert.deepEqual(b.ha.devices[DEVICE_ID].properties, a.ha.devices[DEVICE_ID].properties)
    })
})
