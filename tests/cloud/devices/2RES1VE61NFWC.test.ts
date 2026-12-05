import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2RES1VE61NFWC'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2RES1VE61NFWC'
const META: Metadata = { modelId: MODEL_ID, modelName: '2RES1VE61NFWC', swVersion: 'clip_hna_v2.9.244' }

// Real 0x10EB status capture (LG GSL761MCXV), the panel showed 4C / -18C.
const SAMPLE_STATUS = buf('AA1210EB02040501FF0200000100010093BB')
// Real 0x10EC deltas: a door opened, then closed.
const SAMPLE_DELTA_DOOR_OPEN = buf('AA1E10EC02040501FF0200000100010002040501FF02000101000100B6BB')
const SAMPLE_DELTA_DOOR_CLOSE = buf('AA1E10EC02040501FF0200010100010002040501FF02000001000100B6BB')
// Real 10A8 frames, each door opened and closed on its own.
const FRIDGE_DOOR_OPEN = buf('AA0810A8010139BB')
const FRIDGE_DOOR_CLOSE = buf('AA0810A801003EBB')
const FREEZER_DOOR_OPEN = buf('AA0810A8020138BB')
const FREEZER_DOOR_CLOSE = buf('AA0810A8020039BB')

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('0x10EB status publishes Celsius config and decodes the panel values', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_STATUS)

        const dev = ha.devices[DEVICE_ID]
        assert.ok(dev?.config, 'config published')
        const components = dev.config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(components.freezer_setpoint.unit_of_measurement, '°C')
        assert.equal(components.fresh_air_filter_replace, undefined)

        assert.equal(dev.properties.fridge_setpoint, 4)
        assert.equal(dev.properties.freezer_setpoint, -18)
        assert.equal(dev.properties.express_freeze, 'OFF')
        assert.equal(dev.properties.door, 'OFF')
    })

    test('0x10EC door open and close deltas publish door=ON, then door=OFF', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DELTA_DOOR_OPEN)
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_setpoint, 4)

        thinq.emit('data', SAMPLE_DELTA_DOOR_CLOSE)
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'OFF')
    })

    test('10A8 reports the fridge door and the freezer door separately', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_STATUS)
        const props = ha.devices[DEVICE_ID].properties

        thinq.emit('data', FRIDGE_DOOR_OPEN)
        thinq.emit('data', SAMPLE_DELTA_DOOR_OPEN)
        assert.deepEqual([props.fridge_door, props.freezer_door, props.door], ['ON', 'OFF', 'ON'])
        thinq.emit('data', FRIDGE_DOOR_CLOSE)
        thinq.emit('data', SAMPLE_DELTA_DOOR_CLOSE)
        assert.deepEqual([props.fridge_door, props.freezer_door, props.door], ['OFF', 'OFF', 'OFF'])

        thinq.emit('data', FREEZER_DOOR_OPEN)
        thinq.emit('data', SAMPLE_DELTA_DOOR_OPEN)
        assert.deepEqual([props.fridge_door, props.freezer_door, props.door], ['OFF', 'ON', 'ON'])
        thinq.emit('data', FREEZER_DOOR_CLOSE)
        assert.equal(props.freezer_door, 'OFF')
    })

    test('a closed aggregate door closes a compartment whose 10A8 close was missed', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FREEZER_DOOR_OPEN)
        thinq.emit('data', SAMPLE_DELTA_DOOR_CLOSE)
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_door, 'OFF')
    })
})
