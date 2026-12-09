import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EBIAX_4'
import AABBDevice from '@/cloud/devices/aabb_device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EBIAX_4'

const META: Metadata = {
    modelId: MODEL_ID,
    modelName: MODEL_ID,
    swVersion: '',
}

// Real initial status captured from the appliance:
// fridge 38F, freezer 0F, doors closed,
// Ice Plus off, panel unlocked,
// Cold Drink drawer mode, Cubed Ice on.

const SAMPLE_INITIAL = buf(
    'AA6710EB02060601FF020400000001FFFF0300FFFF00FFFFFFFFFFFFFF02000101010000FF02FFFF58FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0005FFFFFFFFFFFFFFFFFFFF01EABB',
)

const BASE_STATUS = SAMPLE_INITIAL.subarray(4, -2)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function props(ha: MockHAConnection) {
    return ha.devices[DEVICE_ID].properties
}

// Synthetic variations of the real status record.
// These are not additional raw appliance captures.
function statusWith(changes: Record<number, number>) {
    const status = Buffer.from(BASE_STATUS)
    for (const [offset, value] of Object.entries(changes)) status[Number(offset)] = value
    return status
}

function snapshot(changes: Record<number, number>) {
    return AABBDevice.frame(Buffer.concat([Buffer.from([0x10, 0xeb]), statusWith(changes)]))
}

function delta(changes: Record<number, number>) {
    return AABBDevice.frame(Buffer.concat([Buffer.from([0x10, 0xec]), BASE_STATUS, statusWith(changes)]))
}

describe(MODEL_ID, () => {
    test('original captured frame has a valid length and checksum', () => {
        assert.equal(SAMPLE_INITIAL.length, 103)
        assert.equal(BASE_STATUS.length, 97)
        assert.deepEqual(AABBDevice.frame(SAMPLE_INITIAL.subarray(2, -2)), SAMPLE_INITIAL)
    })

    test('config exposes seven read-only entities', () => {
        const { ha } = makeDevice()
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>

        assert.equal(Object.keys(components).length, 7)

        for (const component of Object.values(components)) {
            assert.ok(['sensor', 'binary_sensor'].includes(String(component.platform)))
            assert.equal(component.command_topic, undefined)
        }

        assert.equal(components.fridge_setpoint.unit_of_measurement, '\u00b0F')
    })

    test('real initial status decodes all seven properties', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)

        assert.equal(props(ha).fridge_setpoint, 38)
        assert.equal(props(ha).freezer_setpoint, 0)
        assert.equal(props(ha).door, 'OFF')
        assert.equal(props(ha).ice_plus, 'OFF')
        assert.equal(props(ha).panel_lock, 'OFF')
        assert.equal(props(ha).cubed_ice, 'ON')
        assert.equal(props(ha).flex_setpoint, 'Cold Drink')
    })

    test('verified Fahrenheit setpoint changes', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', delta({ 1: 7, 2: 7 }))

        assert.equal(props(ha).fridge_setpoint, 37)
        assert.equal(props(ha).freezer_setpoint, -1)
    })

    test('door opens and closes', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', delta({ 7: 1 }))
        assert.equal(props(ha).door, 'ON')

        thinq.emit('data', snapshot({ 7: 0 }))
        assert.equal(props(ha).door, 'OFF')
    })

    test('Ice Plus toggles independently', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', delta({ 3: 2 }))
        assert.equal(props(ha).ice_plus, 'ON')

        thinq.emit('data', delta({ 3: 1 }))
        assert.equal(props(ha).ice_plus, 'OFF')
    })

    test('panel lock toggles independently', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', delta({ 10: 2 }))
        assert.equal(props(ha).panel_lock, 'ON')

        thinq.emit('data', delta({ 10: 1 }))
        assert.equal(props(ha).panel_lock, 'OFF')
    })

    test('Cubed Ice follows the user-selected setting', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', delta({ 96: 0 }))
        assert.equal(props(ha).cubed_ice, 'OFF')

        thinq.emit('data', delta({ 96: 1 }))
        assert.equal(props(ha).cubed_ice, 'ON')
    })

    test('all five verified drawer modes decode', () => {
        const { ha, thinq } = makeDevice()

        const modes: [number, string][] = [
            [1, 'Chilled Wine'],
            [2, 'Deli/Snacks'],
            [3, 'Cold Drink'],
            [4, 'Meat/Seafood'],
            [5, 'Freezer'],
        ]

        for (const [code, label] of modes) {
            thinq.emit('data', delta({ 13: code }))
            assert.equal(props(ha).flex_setpoint, label)
        }
    })

    test('unverified drawer modes are not guessed', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', delta({ 13: 6 }))
        assert.equal(props(ha).flex_setpoint, 'Unknown')
    })

    test('startup reproduces the verified status query', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.start()

        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), 'AA0EF0ED1211010000010400EBBB')
    })

    test('all HA write requests are refused', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        for (const property of [
            'fridge_setpoint',
            'freezer_setpoint',
            'flex_setpoint',
            'door',
            'ice_plus',
            'panel_lock',
            'cubed_ice',
        ]) {
            dev.setProperty(property, '1')
        }

        assert.equal(thinq.outbox.length, 0)
    })

    test('malformed and unrelated frames publish no state', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', buf('001122'))
        thinq.emit('data', AABBDevice.frame(buf('1099010203')))
        thinq.emit('data', AABBDevice.frame(buf('10EB010203')))

        assert.equal(props(ha).door, undefined)
        assert.equal(props(ha).fridge_setpoint, undefined)
    })

    test('duplicate snapshots do not republish unchanged state', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)

        let publishCalls = 0
        const realPublish = ha.publishProperty.bind(ha)

        ha.publishProperty = (id, prop, value) => {
            publishCalls++
            return realPublish(id, prop, value)
        }

        thinq.emit('data', SAMPLE_INITIAL)
        assert.equal(publishCalls, 0)
    })
})
