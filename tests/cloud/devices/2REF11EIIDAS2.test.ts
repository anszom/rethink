import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EIIDAS2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EIIDAS2'
const META: Metadata = { modelId: MODEL_ID, modelName: '2REF11EIIDAS2', swVersion: '1.0' }

// All bytes below were captured live from a US LRFXS2503S (degF) running through
// rethink bridge mode, by toggling settings in the LG app while recording.

// Baseline: fridge raw 4 = 40 degF, freezer raw 6 = 0 degF, Ice Plus off (1),
// fresh air 2, smart grid 2, water filter 3 months, unit F. prev closed -> cur open.
const SAMPLE_DOOR_OPEN = buf('AA2A10EC0204060102020300000000FFFFFF00FFFF000204060102020301000000FFFFFF00FFFF00BABB')
const SAMPLE_DOOR_CLOSED = buf('AA2A10EC0204060102020301000000FFFFFF00FFFF000204060102020300000000FFFFFF00FFFF00BABB')

// Fridge setpoint 40 -> 41 degF (raw 4 -> 3).
const SAMPLE_FRIDGE_41F = buf('AA2A10EC0204060102020300000000FFFFFF00FFFF000203060102020300000000FFFFFF00FFFF00B8BB')

// Freezer -4 -> -3 degF (raw 10 -> 9).
const SAMPLE_FREEZER_M3F = buf('AA2A10EC02040A0102020300000000FFFFFF00FFFF000204090102020300000000FFFFFF00FFFF00A0BB')

// Ice Plus on: cur[3] 1 -> 2.
const SAMPLE_ICE_ON = buf('AA2A10EC0204060102020300000000FFFFFF00FFFF000204060202020300000000FFFFFF00FFFF00BABB')

// Smart Learner on: cur[17] 0 -> 1.
const SAMPLE_LEARNER_ON = buf('AA2A10EC0204060102020300000000FFFFFF00FFFF000204060102020300000000FFFFFF00FFFF01BABB')

// Sabbath on: cur[14] 0 -> 1 (Smart Learner already on).
const SAMPLE_SABBATH_ON = buf('AA2A10EC0204060102020300000000FFFFFF00FFFF010204060102020300000000FFFFFF01FFFF01A4BB')

// Sabbath off + smart grid off: cur[14] 1 -> 0, cur[5] 2 -> 0.
const SAMPLE_GRID_OFF = buf('AA2A10EC0204060102020300000000FFFFFF00FFFF010204060102000300000000FFFFFF00FFFF01BBBB')

// Door events (compartment 1 = fridge).
const FRIDGE_DOOR_OPEN = buf('AA0810A8010139BB')
const FRIDGE_DOOR_CLOSED = buf('AA0810A801003EBB')

// Cloud commands as the LG app sent them.
const CLOUD_CMD_START_QUERY = buf('AA0EF0ED1211010000010400EBBB')
const CLOUD_CMD_FRIDGE_41F = buf(
    'AA2FF017FF03FFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF94BB',
)
const CLOUD_CMD_FRIDGE_40F = buf(
    'AA2FF017FF04FFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF97BB',
)
const CLOUD_CMD_FREEZER_M3F = buf(
    'AA2FF017FFFF09FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF92BB',
)
const CLOUD_CMD_ICE_ON = buf(
    'AA2FF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEABB',
)
const CLOUD_CMD_ICE_OFF = buf(
    'AA2FF017FFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB',
)
const CLOUD_CMD_LEARNER_ON = buf(
    'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB',
)
const CLOUD_CMD_SABBATH_ON = buf(
    'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB',
)
const CLOUD_CMD_SABBATH_OFF = buf(
    'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFE8BB',
)
const CLOUD_CMD_GRID_OFF = buf(
    'AA2FF017FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFE8BB',
)
const CLOUD_CMD_GRID_SEASONAL = buf(
    'AA2FF017FFFFFFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEABB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('no config until a status packet reveals the temperature unit', () => {
        const { ha } = makeDevice()
        assert.equal(ha.devices[DEVICE_ID]?.config, undefined)
    })

    test('start() reproduces the query the cloud sends on reconnect', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()

        dev.start()
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), hex(CLOUD_CMD_START_QUERY))
    })

    test('baseline state decodes to the values the LG app showed (40F / 0F)', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED)

        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.fridge_setpoint, 40) // raw 4
        assert.equal(props.freezer_setpoint, 0) // raw 6
        assert.equal(props.ice_plus, 'OFF') // raw 1
        assert.equal(props.smart_learner, 'OFF') // raw 0
        assert.equal(props.sabbath_mode, 'OFF') // raw 0
        assert.equal(props.smart_grid, 'Seasonal Energy Saver') // raw 2
        assert.equal(props.water_filter, 'OFF') // raw 3, replacement starts at 6
        assert.equal(props.water_filter_months, 3)
        assert.equal(props.fridge_door, 'OFF')
        assert.equal(props.freezer_door, 'OFF')
    })

    test('config ranges come from the model-JSON tables', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED)

        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°F')
        assert.equal(components.fridge_setpoint.min, 33)
        assert.equal(components.fridge_setpoint.max, 43)
        assert.equal(components.freezer_setpoint.unit_of_measurement, '°F')
        assert.equal(components.freezer_setpoint.min, -7)
        assert.equal(components.freezer_setpoint.max, 5)
        assert.deepEqual(components.smart_grid.options, ['Not In Use', 'Seasonal Energy Saver', 'Peak Energy Saver'])
    })

    test('fridge setpoint transition 40F -> 41F', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED)
        thinq.emit('data', SAMPLE_FRIDGE_41F)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_setpoint, 41) // raw 3
    })

    test('freezer setpoint transition -4F -> -3F', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_FREEZER_M3F)
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_setpoint, -3) // raw 9
    })

    test('Ice Plus on', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_ICE_ON)
        assert.equal(ha.devices[DEVICE_ID].properties.ice_plus, 'ON') // raw 2
    })

    test('Smart Learner on', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_LEARNER_ON)
        assert.equal(ha.devices[DEVICE_ID].properties.smart_learner, 'ON') // raw 1
    })

    test('Sabbath on, then off with smart grid', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_LEARNER_ON)
        thinq.emit('data', SAMPLE_SABBATH_ON)
        assert.equal(ha.devices[DEVICE_ID].properties.sabbath_mode, 'ON') // raw 1

        thinq.emit('data', SAMPLE_GRID_OFF)
        assert.equal(ha.devices[DEVICE_ID].properties.sabbath_mode, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.smart_grid, 'Not In Use') // raw 0
    })

    test('10A8 events give per-compartment door state', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', FRIDGE_DOOR_OPEN)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_door, 'ON')

        thinq.emit('data', FRIDGE_DOOR_CLOSED)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_door, 'OFF')
    })

    test('the all-closed status flag resynchronises per-compartment state', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', FRIDGE_DOOR_OPEN)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_door, 'ON')

        thinq.emit('data', SAMPLE_DOOR_CLOSED)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_door, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_door, 'OFF')
    })

    test('setProperty fridge_setpoint reproduces the app frame byte for byte', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED) // learns Fahrenheit
        thinq.resetRecorder()

        dev.setProperty('fridge_setpoint', '41')
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), hex(CLOUD_CMD_FRIDGE_41F))
    })

    test('setProperty freezer_setpoint reproduces the app frame byte for byte', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED)
        thinq.resetRecorder()

        dev.setProperty('freezer_setpoint', '-3')
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), hex(CLOUD_CMD_FREEZER_M3F))
    })

    test('setProperty switches reproduce the app frames byte for byte', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED)
        thinq.resetRecorder()

        dev.setProperty('ice_plus', 'ON')
        dev.setProperty('ice_plus', 'OFF')
        dev.setProperty('smart_learner', 'ON')
        dev.setProperty('sabbath_mode', 'ON')
        dev.setProperty('sabbath_mode', 'OFF')
        dev.setProperty('smart_grid', 'Not In Use')
        dev.setProperty('smart_grid', 'Seasonal Energy Saver')

        const sent = thinq.outbox.map((b) => hex(b))
        assert.deepEqual(sent, [
            hex(CLOUD_CMD_ICE_ON),
            hex(CLOUD_CMD_ICE_OFF),
            hex(CLOUD_CMD_LEARNER_ON),
            hex(CLOUD_CMD_SABBATH_ON),
            hex(CLOUD_CMD_SABBATH_OFF),
            hex(CLOUD_CMD_GRID_OFF),
            hex(CLOUD_CMD_GRID_SEASONAL),
        ])
    })

    test('unit-converted setpoints snap to the nearest table value', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED) // learns Fahrenheit
        thinq.resetRecorder()

        // HA publishes 39.99 degF when the user picks 4.44 degC for the 40 degF step.
        dev.setProperty('fridge_setpoint', '39.99')
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), hex(CLOUD_CMD_FRIDGE_40F))
    })

    test('unknown properties and out-of-range setpoints send nothing', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_CLOSED)
        thinq.resetRecorder()

        dev.setProperty('freezer_setpoint', '100')
        dev.setProperty('mystery', 'ON')
        assert.equal(thinq.outbox.length, 0)
    })
})
