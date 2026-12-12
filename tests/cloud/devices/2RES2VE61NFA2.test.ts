import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2RES2VE61NFA2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2RES2VE61NFA2'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '1.0' }

// Real captures from a GS-L6104EV, 2026-12-07. 95-byte status block.
// Initial status: fridge 3 °C, freezer -19 °C, doors closed, Celsius.
const SAMPLE_INITIAL = buf(
    'AA6510EB0205050102000000010001FFFFFF00010000FFFFFFFFFF00FF02000000FF000000FF00FFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FF0000FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0000FFFFFFFF000100FF0008BB',
)
// Delta from the same fridge: a door opened, setpoints unchanged.
const SAMPLE_DOOR_OPEN = buf(
    'AAC410EC0205050102000000010001FFFFFF00010000FFFFFFFFFF00FF02000000FF000000FF00FFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FF0000FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0000FFFFFFFF000100FF000205050102000001010001FFFFFF00010000FFFFFFFFFF00FF02000000FF000000FF00FFFFFFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FF0000FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0000FFFFFFFF000100FF0044BB',
)
// 15-minute energy report: 15 minutes, 10 Wh.
const SAMPLE_ENERGY = buf('AA0910AF0F000ADEBB')
// 15-minute usage report: door openings 3 (total 4), open 68 s (total 126 s).
const SAMPLE_USAGE = buf('AA2C10C5020601000300000402000000000003000300000311004400007E1200000000001300260000265FBB')

// F017 setpoint writes as sent to the real fridge on 2026-12-12; it answered 10 00 17 00 and its next
// status showed only the new setpoint.
const SENT_FRIDGE_4C =
    'AA7CF017FF04FFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBABB'
const SENT_FRIDGE_3C =
    'AA7CF017FF05FFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFA5BB'
const SENT_FREEZER_M18C =
    'AA7CF017FFFF04FFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBABB'
const SENT_FREEZER_M19C =
    'AA7CF017FFFF05FFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFA5BB'

const hex = (b: Buffer) => b.toString('hex').toUpperCase()

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('initial status publishes config and decodes setpoints and door', () => {
        const { ha, thinq } = makeDevice()
        assert.ok(!(DEVICE_ID in ha.devices))
        thinq.emit('data', SAMPLE_INITIAL)

        const dev = ha.devices[DEVICE_ID]
        const components = dev.config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.platform, 'number')
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(components.fridge_setpoint.min, 1)
        assert.equal(components.fridge_setpoint.max, 7)
        assert.equal(components.freezer_setpoint.platform, 'number')
        assert.equal(components.freezer_setpoint.min, -23)
        assert.equal(components.freezer_setpoint.max, -15)
        assert.equal(components.door.platform, 'binary_sensor')
        assert.equal(components.energy.device_class, 'energy')
        assert.equal(components.energy.state_class, 'total_increasing')
        assert.equal(components.door_open_time.device_class, 'duration')

        assert.equal(dev.properties.fridge_setpoint, 3)
        assert.equal(dev.properties.freezer_setpoint, -19)
        assert.equal(dev.properties.door, 'OFF')
    })

    test('status delta reports the door open', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.emit('data', SAMPLE_DOOR_OPEN)
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_setpoint, 3)
    })

    test('15-minute energy reports add up to a running total', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.emit('data', SAMPLE_ENERGY)
        thinq.emit('data', SAMPLE_ENERGY)
        assert.equal(ha.devices[DEVICE_ID].properties.energy, 20)
    })

    test('usage report gives the door totals', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.emit('data', SAMPLE_USAGE)
        const p = ha.devices[DEVICE_ID].properties
        assert.equal(p.door_openings, 4)
        assert.equal(p.door_open_time, 126)
    })

    test('HA setpoint writes send the F017 commands checked on the fridge', () => {
        const cases: [string, string, string][] = [
            ['fridge_setpoint', '4', SENT_FRIDGE_4C],
            ['fridge_setpoint', '3', SENT_FRIDGE_3C],
            ['freezer_setpoint', '-18', SENT_FREEZER_M18C],
            ['freezer_setpoint', '-19', SENT_FREEZER_M19C],
        ]
        for (const [prop, value, expected] of cases) {
            const { thinq, dev } = makeDevice()
            thinq.emit('data', SAMPLE_INITIAL)
            thinq.resetRecorder()
            dev.setProperty(prop, value)
            assert.equal(thinq.outbox.length, 1, `${prop}=${value}`)
            assert.equal(hex(thinq.outbox[0]), expected, `${prop}=${value}`)
        }
    })

    test('out-of-range or unknown writes send nothing', () => {
        const cases: [string, string][] = [
            ['fridge_setpoint', '0'],
            ['fridge_setpoint', '8'],
            ['fridge_setpoint', '3.5'],
            ['freezer_setpoint', '-24'],
            ['freezer_setpoint', '-14'],
            ['nonsense', '1'],
        ]
        for (const [prop, value] of cases) {
            const { thinq, dev } = makeDevice()
            thinq.emit('data', SAMPLE_INITIAL)
            thinq.resetRecorder()
            dev.setProperty(prop, value)
            assert.equal(thinq.outbox.length, 0, `${prop}=${value}`)
        }
    })
})
