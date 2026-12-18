import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EID___2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EID___2'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '' }

// Every fixture below is a real frame captured from an LFXS26973S (2REF11EID___2) through the
// rethink bridge, each change made at the front panel, in °F.

// 10EB status after the start query: 36 °F / -1 °F, doors closed.
const INITIAL = buf('AA1510EB020B0901020200000000FFFFFFFF0084BB')

// 10EC deltas (previous block, then current block).
const DOOR_OPEN = buf('AA2410EC020B0901020200000000FFFFFFFF00020B0901020200010000FFFFFFFF00ACBB')
const DOOR_CLOSED = buf('AA2410EC020B0901020200010000FFFFFFFF00020B0901020200000000FFFFFFFF00ACBB')

// The fridge setpoint stepped once through its whole range from 36 °F, wrapping from 33 to 46.
const FRIDGE_CYCLE = [
    'AA2410EC020B0901020200000000FFFFFFFF00020C0901020200000000FFFFFFFF00ACBB',
    'AA2410EC020C0901020200000000FFFFFFFF00020D0901020200000000FFFFFFFF00AEBB',
    'AA2410EC020D0901020200000000FFFFFFFF00020E0901020200000000FFFFFFFF00A8BB',
    'AA2410EC020E0901020200000000FFFFFFFF0002010901020200000000FFFFFFFF00A4BB',
    'AA2410EC02010901020200000000FFFFFFFF0002020901020200000000FFFFFFFF00B0BB',
    'AA2410EC02020901020200000000FFFFFFFF0002030901020200000000FFFFFFFF00B2BB',
    'AA2410EC02030901020200000000FFFFFFFF0002040901020200000000FFFFFFFF00BCBB',
    'AA2410EC02040901020200000000FFFFFFFF0002050901020200000000FFFFFFFF00BEBB',
    'AA2410EC02050901020200000000FFFFFFFF0002060901020200000000FFFFFFFF00B8BB',
    'AA2410EC02060901020200000000FFFFFFFF0002070901020200000000FFFFFFFF00BABB',
    'AA2410EC02070901020200000000FFFFFFFF0002080901020200000000FFFFFFFF00A4BB',
    'AA2410EC02080901020200000000FFFFFFFF0002090901020200000000FFFFFFFF00A6BB',
    'AA2410EC02090901020200000000FFFFFFFF00020A0901020200000000FFFFFFFF00A0BB',
    'AA2410EC020A0901020200000000FFFFFFFF00020B0901020200000000FFFFFFFF00A2BB',
].map(buf)

// Then the freezer setpoint from -1 °F, wrapping from -6 to 8.
const FREEZER_CYCLE = [
    'AA2410EC020B0901020200000000FFFFFFFF00020B0A01020200000000FFFFFFFF00ACBB',
    'AA2410EC020B0A01020200000000FFFFFFFF00020B0B01020200000000FFFFFFFF00AEBB',
    'AA2410EC020B0B01020200000000FFFFFFFF00020B0C01020200000000FFFFFFFF00A8BB',
    'AA2410EC020B0C01020200000000FFFFFFFF00020B0D01020200000000FFFFFFFF00AABB',
    'AA2410EC020B0D01020200000000FFFFFFFF00020B0101020200000000FFFFFFFF00A1BB',
    'AA2410EC020B0101020200000000FFFFFFFF00020B0201020200000000FFFFFFFF00BCBB',
    'AA2410EC020B0201020200000000FFFFFFFF00020B0301020200000000FFFFFFFF00BEBB',
    'AA2410EC020B0301020200000000FFFFFFFF00020B0401020200000000FFFFFFFF00B8BB',
    'AA2410EC020B0401020200000000FFFFFFFF00020B0501020200000000FFFFFFFF00BABB',
    'AA2410EC020B0501020200000000FFFFFFFF00020B0601020200000000FFFFFFFF00A4BB',
    'AA2410EC020B0601020200000000FFFFFFFF00020B0701020200000000FFFFFFFF00A6BB',
    'AA2410EC020B0701020200000000FFFFFFFF00020B0801020200000000FFFFFFFF00A0BB',
    'AA2410EC020B0801020200000000FFFFFFFF00020B0901020200000000FFFFFFFF00A2BB',
].map(buf)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function props(ha: MockHAConnection) {
    return ha.devices[DEVICE_ID].properties
}

describe(MODEL_ID, () => {
    test('start sends the status query', () => {
        const { dev, thinq } = makeDevice()
        dev.start()
        assert.ok(thinq.outbox.some((b) => b.toString('hex').toUpperCase().includes('F0ED1211010000010400')))
    })

    test('config is read-only', () => {
        const { ha } = makeDevice()
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.deepEqual(Object.keys(components).sort(), ['door', 'freezer_setpoint', 'fridge_setpoint'])
        for (const [name, c] of Object.entries(components)) assert.equal(c.command_topic, undefined, name)
    })

    test('initial status decodes', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', INITIAL)
        assert.equal(props(ha).fridge_setpoint, 36)
        assert.equal(props(ha).freezer_setpoint, -1)
        assert.equal(props(ha).door, 'OFF')
    })

    test('door decodes', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', DOOR_OPEN)
        assert.equal(props(ha).door, 'ON')
        thinq.emit('data', DOOR_CLOSED)
        assert.equal(props(ha).door, 'OFF')
    })

    test('fridge setpoint follows the panel through its range', () => {
        const { ha, thinq } = makeDevice()
        const seen = FRIDGE_CYCLE.map((frame) => {
            thinq.emit('data', frame)
            assert.equal(props(ha).freezer_setpoint, -1)
            return props(ha).fridge_setpoint
        })
        assert.deepEqual(seen, [35, 34, 33, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37, 36])
    })

    test('freezer setpoint follows the panel through its range', () => {
        const { ha, thinq } = makeDevice()
        const seen = FREEZER_CYCLE.map((frame) => {
            thinq.emit('data', frame)
            assert.equal(props(ha).fridge_setpoint, 36)
            return props(ha).freezer_setpoint
        })
        assert.deepEqual(seen, [-2, -3, -4, -6, 8, 6, 5, 4, 3, 2, 1, 0, -1])
    })
})
