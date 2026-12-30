import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EIISH_2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EIISH_2'
const META: Metadata = { modelId: MODEL_ID, modelName: '2REF11EIISH_2', swVersion: 'clip_hna_v1.9.183' }

// Captured from a live GF-L570MBL (AU, Celsius). Temperatures are as read off the front panel;
// 7 and -15 (the warm ends) follow from the order the panel cycles in.
const START_QUERY = buf('AA0EF0ED1211010000010400EBBB')
const INITIAL = buf('AA1810EB0204040101020600010000FFFFFF00FFFF019BBB')
const SETPOINTS: [Buffer, number, number][] = [
    [buf('AA2A10EC0204040101020600010000FFFFFF00FFFF010204040101020601010000FFFFFF00FFFF01A6BB'), 4, -18],
    [buf('AA2A10EC0204040101020600010000FFFFFF00FFFF010204050101020600010000FFFFFF00FFFF01A6BB'), 4, -19],
    [buf('AA2A10EC0204050101020600010000FFFFFF00FFFF010205050101020600010000FFFFFF00FFFF01A0BB'), 3, -19],
    [buf('AA2A10EC0205060101020600010000FFFFFF00FFFF010206060101020600010000FFFFFF00FFFF01ACBB'), 2, -20],
    [buf('AA2A10EC0206080101020600010000FFFFFF00FFFF010206090101020600010000FFFFFF00FFFF01AABB'), 2, -23],
    [buf('AA2A10EC0206090101020600010000FFFFFF00FFFF010206010101020600010000FFFFFF00FFFF01ADBB'), 2, -15],
    [buf('AA2A10EC0206040101020600010000FFFFFF00FFFF010207040101020600010000FFFFFF00FFFF01A2BB'), 1, -18],
    [buf('AA2A10EC0207040101020600010000FFFFFF00FFFF010201040101020600010000FFFFFF00FFFF01A7BB'), 7, -18],
]
const PURE_N_FRESH_POWER = buf('AA2A10EC0204040101020600010000FFFFFF00FFFF010204040103020600010000FFFFFF00FFFF01A1BB')
const CHILD_LOCK_ON = buf('AA2A10EC0204040101020600010000FFFFFF00FFFF010204040101020600010001FFFFFF00FFFF01A6BB')
const EXPRESS_FREEZE_ON = buf('AA2A10EC0204040101020600010000FFFFFF00FFFF010204040201020600010000FFFFFF00FFFF01A6BB')
const ACK = buf('AA08100017008CBB')
const FRIDGE_DOOR_OPEN = buf('AA0810A8010139BB')
const FRIDGE_DOOR_CLOSED = buf('AA0810A801003EBB')
const FREEZER_DOOR_OPEN = buf('AA0810A8020138BB')
const FREEZER_DOOR_CLOSED = buf('AA0810A8020039BB')

// Each of these was sent to the fridge, which acknowledged it and reported the new value.
const WRITES: [string, string, string][] = [
    [
        'fridge_setpoint',
        '3',
        'AA2FF017FF05FFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEABB',
    ],
    [
        'fridge_setpoint',
        '4',
        'AA2FF017FF04FFFFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBBB',
    ],
    [
        'freezer_setpoint',
        '-19',
        'AA2FF017FFFF05FFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEABB',
    ],
    [
        'freezer_setpoint',
        '-18',
        'AA2FF017FFFF04FFFFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBBB',
    ],
    [
        'fresh_air_filter',
        'Auto',
        'AA2FF017FFFFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFBB',
    ],
    [
        'fresh_air_filter',
        'Power',
        'AA2FF017FFFFFFFF03FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEEBB',
    ],
    [
        'fresh_air_filter',
        'Off',
        'AA2FF017FFFFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFECBB',
    ],
    [
        'express_freeze',
        'ON',
        'AA2FF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFBB',
    ],
    [
        'express_freeze',
        'OFF',
        'AA2FF017FFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFECBB',
    ],
]

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    const state = (prop: string) => ha.devices[DEVICE_ID]?.properties[prop]
    return { ha, thinq, dev, state }
}

describe(MODEL_ID, () => {
    test('asks for the status on start', () => {
        const { thinq, dev } = makeDevice()
        dev.start()
        assert.equal(hex(thinq.outbox[0]), hex(START_QUERY))
    })

    test('initial status', () => {
        const { thinq, state } = makeDevice()
        thinq.emit('data', INITIAL)
        assert.equal(state('fridge_setpoint'), 4)
        assert.equal(state('freezer_setpoint'), -18)
        assert.equal(state('fresh_air_filter'), 'Off')
        assert.equal(state('water_filter_months'), 6)
        assert.equal(state('child_lock'), 'OFF')
        assert.equal(state('fridge_door'), 'OFF')
        assert.equal(state('express_freeze'), 'OFF')
        assert.equal(state('smart_grid'), undefined)
    })

    test('setpoints match the front panel', () => {
        const { thinq, state } = makeDevice()
        for (const [packet, fridge, freezer] of SETPOINTS) {
            thinq.emit('data', packet)
            assert.deepEqual([state('fridge_setpoint'), state('freezer_setpoint')], [fridge, freezer])
        }
    })

    test('Pure N Fresh and child lock', () => {
        const { thinq, state } = makeDevice()
        thinq.emit('data', PURE_N_FRESH_POWER)
        assert.equal(state('fresh_air_filter'), 'Power')
        thinq.emit('data', CHILD_LOCK_ON)
        assert.equal(state('child_lock'), 'ON')
    })

    test('doors report per compartment', () => {
        const { thinq, state } = makeDevice()
        thinq.emit('data', FRIDGE_DOOR_OPEN)
        assert.equal(state('fridge_door'), 'ON')
        thinq.emit('data', FREEZER_DOOR_OPEN)
        thinq.emit('data', FRIDGE_DOOR_CLOSED)
        assert.equal(state('fridge_door'), 'OFF')
        assert.equal(state('freezer_door'), 'ON')
        thinq.emit('data', FREEZER_DOOR_CLOSED)
        assert.equal(state('freezer_door'), 'OFF')
    })

    test('express freeze status', () => {
        const { thinq, state } = makeDevice()
        thinq.emit('data', EXPRESS_FREEZE_ON)
        assert.equal(state('express_freeze'), 'ON')
    })

    test('writes send the frames the fridge accepted', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', INITIAL)
        for (const [prop, value, frame] of WRITES) {
            dev.setProperty(prop, value)
            assert.equal(hex(thinq.outbox[thinq.outbox.length - 1]), frame)
        }
    })

    test('ignores the write acknowledgement and smart grid', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', INITIAL)
        thinq.emit('data', ACK)
        dev.setProperty('smart_grid', 'Not In Use')
        assert.equal(thinq.outbox.length, 0)
    })
})
