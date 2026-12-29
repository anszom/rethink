import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EBNSP_2'
import AABBDevice from '@/cloud/devices/aabb_device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EBNSP_2'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: 'clip_hna_v2.9.244' }

// Captured from a live 2REF11EBNSP_2 through rethink's bridge mode (Celsius).
// Frames are AA <length> 10 EB <18-byte status> <cksum> BB (initial) or
// AA <length> 10 EC <18-byte prev> <18-byte current> <cksum> BB (delta; only current is used).
const CLOUD_CMD_START_QUERY = buf('AA0EF0ED1211010000010400EBBB')
const SAMPLE_INITIAL = buf('AA1810EB020201010200FF00010001FFFFFFFFFFFF0194BB')
const SAMPLE_INITIAL_LOCKED = buf('AA1810EB020201010200FF00010002FFFFFFFFFFFF0197BB')
const SAMPLE_DELTA_DOOR_OPEN = buf(
    'AA2A10EC020201010200FF00010001FFFFFFFFFFFF01020201010200FF01010001FFFFFFFFFFFF018CBB',
)
const SAMPLE_DELTA_DOOR_CLOSED = buf(
    'AA2A10EC020201010200FF01010001FFFFFFFFFFFF01020201010200FF00010001FFFFFFFFFFFF018CBB',
)
const SAMPLE_DELTA_LOCK_ON = buf('AA2A10EC020201010200FF00010001FFFFFFFFFFFF01020201010200FF00010002FFFFFFFFFFFF018CBB')
const SAMPLE_DELTA_LOCKED_DOOR_OPEN = buf(
    'AA2A10EC020201010200FF00010002FFFFFFFFFFFF01020201010200FF01010002FFFFFFFFFFFF018EBB',
)
const SAMPLE_DELTA_LOCKED_DOOR_CLOSED = buf(
    'AA2A10EC020201010200FF01010002FFFFFFFFFFFF01020201010200FF00010002FFFFFFFFFFFF018EBB',
)

// 10A8 per-compartment door events (01=fridge, 02=freezer, state 00=closed 01=open).
const FRIDGE_DOOR_OPEN = buf('AA0810A8010139BB')
const FRIDGE_DOOR_CLOSED = buf('AA0810A801003EBB')
const FREEZER_DOOR_OPEN = buf('AA0810A8020138BB')
const FREEZER_DOOR_CLOSED = buf('AA0810A8020039BB')
const UNKNOWN_COMPARTMENT = buf('AA0810A800003FBB')

// Other frames captured from the same unit.
const IGNORED_10AF = buf('AA0B10AF1900000201C5BB')
const IGNORED_1018 = buf('AA0A101800E10234A6BB')
const IGNORED_1077 = buf('AA071077016CBB')

// Controls sent to the live unit through rethink and the device's 10EC replies.
const CMD_EXPRESS_ON = buf(
    'AA2FF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFBB',
)
const RESPONSE_EXPRESS_ON = buf('AA2A10EC020201010200FF00010002FFFFFFFFFFFF01020201020200FF00010002FFFFFFFFFFFF018EBB')
const CMD_EXPRESS_OFF = buf(
    'AA2FF017FFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFECBB',
)
const RESPONSE_EXPRESS_OFF = buf('AA2A10EC020201020200FF00010002FFFFFFFFFFFF01020201010200FF00010002FFFFFFFFFFFF018EBB')
const CMD_SMART_LEARNER_OFF = buf(
    'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEDBB',
)
const RESPONSE_SMART_LEARNER_OFF = buf(
    'AA2A10EC020201010200FF00010002FFFFFFFFFFFF01020201010200FF00010002FFFFFFFFFFFF008CBB',
)
const CMD_SMART_LEARNER_ON = buf(
    'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFECBB',
)
const RESPONSE_SMART_LEARNER_ON = buf(
    'AA2A10EC020201010200FF00010002FFFFFFFFFFFF00020201010200FF00010002FFFFFFFFFFFF018CBB',
)
const CMD_FRIDGE_5C = buf(
    'AA2FF017FF03FFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFE8BB',
)
const RESPONSE_FRIDGE_5C = buf('AA2A10EC020201010200FF00010002FFFFFFFFFFFF01020301010200FF00010002FFFFFFFFFFFF018EBB')
const CMD_FRIDGE_6C = buf(
    'AA2FF017FF02FFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFE9BB',
)
const RESPONSE_FRIDGE_6C = buf('AA2A10EC020301010200FF00010002FFFFFFFFFFFF01020201010200FF00010002FFFFFFFFFFFF018EBB')

const BASE_STATUS = SAMPLE_INITIAL.subarray(4, 22)

// Synthetic variations of the captured status record (not additional appliance captures).
function withFields(changes: Record<number, number>) {
    const status = Buffer.from(BASE_STATUS)
    for (const [offset, value] of Object.entries(changes)) status[Number(offset)] = value
    return AABBDevice.frame(Buffer.concat([Buffer.from([0x10, 0xeb]), status]))
}

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function components(ha: MockHAConnection) {
    return ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
}

function commandPayload(packet: Buffer) {
    assert.equal(packet[2], 0xf0)
    assert.equal(packet[3], 0x17)
    const payload = packet.subarray(4, packet.length - 2)
    assert.equal(payload.length, 41)
    return payload
}

describe(MODEL_ID, () => {
    test('no config until a status packet reveals the temperature unit', () => {
        const { ha } = makeDevice()
        assert.equal(ha.devices[DEVICE_ID], undefined)
    })

    test('start() sends the query captured from the LG cloud', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()

        dev.start()
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), hex(CLOUD_CMD_START_QUERY))
    })

    test('10EB initial status decodes the captured fridge state', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)

        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.fridge_setpoint, 6) // raw 2 -> 6 C
        assert.equal(props.freezer_setpoint, -15) // raw 1 -> -15 C
        assert.equal(props.door, 'OFF')
        assert.equal(props.fridge_door, 'OFF')
        assert.equal(props.freezer_door, 'OFF')
        assert.equal(props.express_freeze, 'OFF') // raw 1
        assert.equal(props.fresh_air_filter, 'Auto') // raw 2
        assert.equal(props.fresh_air_filter_replace, 'OFF')
        assert.equal(props.smart_learner, 'ON') // raw 17 = 1, smartCareV2
        assert.equal(props.panel_lock, 'OFF') // raw 10 = 1, unlocked
    })

    test('Celsius entities use the model JSON tables and names', () => {
        const { ha, thinq } = makeDevice()
        thinq.resetRecorder()
        thinq.emit('data', SAMPLE_INITIAL)

        const c = components(ha)
        assert.equal(c.fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(c.fridge_setpoint.min, 1)
        assert.equal(c.fridge_setpoint.max, 7)
        assert.equal(c.freezer_setpoint.unit_of_measurement, '°C')
        assert.equal(c.freezer_setpoint.min, -23)
        assert.equal(c.freezer_setpoint.max, -15)
        assert.deepEqual(c.fresh_air_filter.options, ['Off', 'Auto', 'Power'])
        assert.equal(c.express_freeze.name, 'Express Freeze')
        assert.equal(c.fresh_air_filter.name, 'Pure N Fresh')
        assert.equal(c.fresh_air_filter_replace.name, 'Pure N Fresh filter health')
        assert.equal(c.smart_learner.name, 'Smart Learner')
        assert.equal(c.panel_lock.name, 'Control panel locked')
        assert.equal(c.flex_setpoint, undefined)
        assert.equal(c.water_filter, undefined)
    })

    test('10EC and 10A8 door events update aggregate and per-compartment sensors', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        const props = () => ha.devices[DEVICE_ID].properties

        thinq.emit('data', SAMPLE_DELTA_DOOR_OPEN)
        assert.equal(props().door, 'ON')
        assert.equal(props().fridge_door, 'OFF', 'aggregate open does not guess which compartment')

        thinq.emit('data', FRIDGE_DOOR_OPEN)
        assert.equal(props().fridge_door, 'ON')
        assert.equal(props().freezer_door, 'OFF')
        thinq.emit('data', FRIDGE_DOOR_CLOSED)
        assert.equal(props().fridge_door, 'OFF')

        thinq.emit('data', SAMPLE_DELTA_DOOR_CLOSED)
        assert.equal(props().door, 'OFF')

        thinq.emit('data', FREEZER_DOOR_OPEN)
        assert.equal(props().freezer_door, 'ON')
        assert.equal(props().fridge_door, 'OFF')
        thinq.emit('data', FREEZER_DOOR_CLOSED)
        assert.equal(props().freezer_door, 'OFF')
    })

    test('closed status resynchronises both compartments after a missed close event', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.emit('data', FRIDGE_DOOR_OPEN)
        thinq.emit('data', FREEZER_DOOR_OPEN)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_door, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_door, 'ON')

        thinq.emit('data', SAMPLE_DELTA_DOOR_CLOSED)
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_door, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_door, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'OFF')
    })

    test('captured display-lock transition sets panel_lock and later frames keep it', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        assert.equal(ha.devices[DEVICE_ID].properties.panel_lock, 'OFF')

        thinq.emit('data', SAMPLE_DELTA_LOCK_ON)
        assert.equal(ha.devices[DEVICE_ID].properties.panel_lock, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_setpoint, 6)

        thinq.emit('data', SAMPLE_INITIAL_LOCKED)
        assert.equal(ha.devices[DEVICE_ID].properties.panel_lock, 'ON')

        thinq.emit('data', SAMPLE_DELTA_LOCKED_DOOR_OPEN)
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.panel_lock, 'ON')

        thinq.emit('data', SAMPLE_DELTA_LOCKED_DOOR_CLOSED)
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.panel_lock, 'ON')
    })

    test('Pure N Fresh modes and Replace health follow the model JSON mapping', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)

        thinq.emit('data', withFields({ 4: 3 }))
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter, 'Power')

        thinq.emit('data', withFields({ 4: 1 }))
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter, 'Off')

        thinq.emit('data', withFields({ 4: 4 }))
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter, 'None')
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter_replace, 'ON')

        thinq.emit('data', withFields({ 4: 2 }))
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter, 'Auto')
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter_replace, 'OFF')
    })

    test('Smart Learner OFF is descriptor-derived from smartCareV2 code 0', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        assert.equal(ha.devices[DEVICE_ID].properties.smart_learner, 'ON')

        thinq.emit('data', withFields({ 17: 0 }))
        assert.equal(ha.devices[DEVICE_ID].properties.smart_learner, 'OFF')
    })

    test('Fahrenheit tables from the model JSON decode nonlinear freezer values', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', withFields({ 8: 0, 1: 1, 2: 15 }))

        const c = components(ha)
        assert.equal(c.fridge_setpoint.unit_of_measurement, '°F')
        assert.equal(c.fridge_setpoint.min, 33)
        assert.equal(c.fridge_setpoint.max, 46)
        assert.equal(c.freezer_setpoint.unit_of_measurement, '°F')
        assert.equal(c.freezer_setpoint.min, -17)
        assert.equal(c.freezer_setpoint.max, 7)

        assert.equal(ha.devices[DEVICE_ID].properties.fridge_setpoint, 46) // raw 1
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_setpoint, -17) // raw 15

        thinq.emit('data', withFields({ 8: 0, 1: 14, 2: 12 }))
        assert.equal(ha.devices[DEVICE_ID].properties.fridge_setpoint, 33) // raw 14
        assert.equal(ha.devices[DEVICE_ID].properties.freezer_setpoint, -7) // raw 12, not linear
    })

    test('unrecognised and undecoded frames are ignored without warnings', () => {
        const { ha, thinq, dev } = makeDevice()
        const warnings: unknown[] = []
        const original = console.warn
        console.warn = (...args: unknown[]) => warnings.push(args)
        try {
            thinq.emit('data', IGNORED_10AF)
            thinq.emit('data', IGNORED_1018)
            thinq.emit('data', IGNORED_1077)
            thinq.emit('data', UNKNOWN_COMPARTMENT)
            dev.processAABB(buf('10a80000'))
            dev.processAABB(buf('10a80301'))
            dev.processAABB(buf('10a80102'))
        } finally {
            console.warn = original
        }
        assert.deepEqual(warnings, [])
        assert.equal(ha.devices[DEVICE_ID], undefined)
    })

    test('captured control responses decode their state fields', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        const props = () => ha.devices[DEVICE_ID].properties

        thinq.emit('data', RESPONSE_EXPRESS_ON)
        assert.equal(props().express_freeze, 'ON')
        thinq.emit('data', RESPONSE_EXPRESS_OFF)
        assert.equal(props().express_freeze, 'OFF')

        thinq.emit('data', RESPONSE_SMART_LEARNER_OFF)
        assert.equal(props().smart_learner, 'OFF')
        thinq.emit('data', RESPONSE_SMART_LEARNER_ON)
        assert.equal(props().smart_learner, 'ON')

        thinq.emit('data', RESPONSE_FRIDGE_5C)
        assert.equal(props().fridge_setpoint, 5)
        thinq.emit('data', RESPONSE_FRIDGE_6C)
        assert.equal(props().fridge_setpoint, 6)
    })

    test('HA writes reproduce the packets the live unit accepted', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)

        const cases: [string, string, Buffer][] = [
            ['express_freeze', 'ON', CMD_EXPRESS_ON],
            ['express_freeze', 'OFF', CMD_EXPRESS_OFF],
            ['smart_learner', 'OFF', CMD_SMART_LEARNER_OFF],
            ['smart_learner', 'ON', CMD_SMART_LEARNER_ON],
            ['fridge_setpoint', '5', CMD_FRIDGE_5C],
            ['fridge_setpoint', '6', CMD_FRIDGE_6C],
        ]
        for (const [prop, value, expected] of cases) {
            thinq.resetRecorder()
            dev.setProperty(prop, value)
            assert.equal(thinq.outbox.length, 1, `${prop}=${value}`)
            assert.equal(hex(thinq.outbox[0]), hex(expected), `${prop}=${value}`)
        }
    })

    test('freezer writes use the common 41-byte F017 layout', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('freezer_setpoint', '-20')
        assert.equal(thinq.outbox.length, 1)
        const freezer = commandPayload(thinq.outbox[0])
        assert.equal(freezer[2], 6)
        assert.equal(freezer[8], 1)
        for (let i = 0; i < freezer.length; i++) if (i !== 2 && i !== 8) assert.equal(freezer[i], 0xff, `freezer[${i}]`)
    })

    test('Fahrenheit writes use model JSON codes and reject values outside the table', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', withFields({ 8: 0, 1: 1, 2: 15 }))

        thinq.resetRecorder()
        dev.setProperty('fridge_setpoint', '46')
        let payload = commandPayload(thinq.outbox[0])
        assert.equal(payload[1], 1)
        assert.equal(payload[8], 0)
        assert.equal(payload[2], 0xff)

        thinq.resetRecorder()
        dev.setProperty('freezer_setpoint', '-17')
        payload = commandPayload(thinq.outbox[0])
        assert.equal(payload[2], 15)
        assert.equal(payload[8], 0)
        assert.equal(payload[1], 0xff)

        thinq.resetRecorder()
        dev.setProperty('freezer_setpoint', '-4') // skipped by this model's table
        assert.equal(thinq.outbox.length, 0)
    })

    test('unknown properties and out-of-range Celsius setpoints emit no packet', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('fridge_setpoint', '99')
        dev.setProperty('freezer_setpoint', '0')
        dev.setProperty('nonsense', 'ON')
        assert.equal(thinq.outbox.length, 0)
    })
})
