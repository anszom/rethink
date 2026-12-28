import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REFTADBN3__U'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REFTADBN3__U'
const META: Metadata = {
    modelId: MODEL_ID,
    modelName: MODEL_ID,
    swVersion: 'clip_ble_v2.9.244',
}

// Real packets captured from the appliance on rethink. The panel showed 2 C / -18 C, and each
// change below was made at the appliance while capturing.

// 10EB reply to the F0ED status request: 2 C, -18 C, Express Freeze off, doors closed, Celsius
const SAMPLE_STATUS =
    'AA4710EB02060401FFFFFF00010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007812BB'
// 10EC (previous, current) as the fridge door opened
const SAMPLE_DOOR_OPEN =
    'AA8810EC02060401FFFFFF00010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007802060401FFFFFF01010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078B0BB'
// Express Freeze switched on at the panel, door still open
const SAMPLE_EXPRESS_ON =
    'AA8810EC02060401FFFFFF01010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007802060402FFFFFF01010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078B2BB'
// and off again
const SAMPLE_EXPRESS_OFF =
    'AA8810EC02060402FFFFFF01010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007802060401FFFFFF01010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078B2BB'
// door closed
const SAMPLE_DOOR_CLOSED =
    'AA8810EC02060401FFFFFF01010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007802060401FFFFFF00010001FFFFFFFFFFFF00FFFFFFFFFFFFFFFF010101FF00FFFFFFFFFFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078B0BB'
// An event frame the appliance sent alongside the Express Freeze changes. Unacked, it repeats
// such frames six times and then stops reporting.
const SAMPLE_EVENT = 'AA13107200010A000000000000000000001FBB'

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('captured status reply publishes the panel setpoints in Celsius', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', buf(SAMPLE_STATUS))

        const device = ha.devices[DEVICE_ID]
        assert.ok(device?.config)
        const components = device.config.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(components.freezer_setpoint.unit_of_measurement, '°C')

        assert.equal(device.properties.fridge_setpoint, 2)
        assert.equal(device.properties.freezer_setpoint, -18)
        assert.equal(device.properties.door, 'OFF')
        assert.equal(device.properties.express_freeze, 'OFF')
    })

    test('captured door packets publish open and closed from the current record', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', buf(SAMPLE_DOOR_OPEN))
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'ON')

        thinq.emit('data', buf(SAMPLE_DOOR_CLOSED))
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'OFF')
    })

    test('captured Express Freeze packets publish ON and OFF', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', buf(SAMPLE_EXPRESS_ON))
        assert.equal(ha.devices[DEVICE_ID].properties.express_freeze, 'ON')

        thinq.emit('data', buf(SAMPLE_EXPRESS_OFF))
        assert.equal(ha.devices[DEVICE_ID].properties.express_freeze, 'OFF')
    })

    test('event frames are acked so the appliance keeps reporting', () => {
        const { thinq } = makeDevice()
        thinq.resetRecorder()
        thinq.emit('data', buf(SAMPLE_EVENT))
        assert.deepEqual(thinq.sent, [{ cmd: 'ack', type: 1, data: 'AA08F00072044DBB' }])
    })

    test('start requests a complete status snapshot', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.start()
        assert.equal(hex(thinq.outbox[0]), 'AA0EF0ED1211010000010400EBBB')
    })
})
