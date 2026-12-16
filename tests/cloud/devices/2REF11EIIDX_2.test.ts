import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EIIDX_2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EIIDX_2'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '1.0' }

// Captured from an LRFS28XBS (US, °F) in bridge mode while operating it from the LG app.
const INITIAL = 'AA1810EB0209060102020500000000FFFFFF00FFFF0181BB' // the panel showed 35°F / 0°F
const START_QUERY = 'AA0EF0ED1211010000010400EBBB'

const FRIDGE_DOOR_OPEN = 'AA0810A8010139BB'
const FRIDGE_DOOR_CLOSED = 'AA0810A801003EBB'
const FREEZER_DOOR_OPEN = 'AA0810A8020138BB'
const FREEZER_DOOR_CLOSED = 'AA0810A8020039BB'
const ANY_DOOR_OPEN = 'AA2A10EC0209060102020500000000FFFFFF00FFFF000209060102020501000000FFFFFF00FFFF00A8BB'
const ALL_DOORS_CLOSED = 'AA2A10EC0209060102020501000000FFFFFF00FFFF000209060102020500000000FFFFFF00FFFF00A8BB'

// [property, value, the cloud's command, the status report that followed]
const CHANGES: [string, string, string, string][] = [
    [
        'fridge_setpoint',
        '36',
        'AA2FF017FF08FFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF93BB',
        'AA2A10EC0209060102020500000000FFFFFF00FFFF000208060102020500000000FFFFFF00FFFF00AEBB',
    ],
    [
        'fridge_setpoint',
        '35',
        'AA2FF017FF09FFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF92BB',
        'AA2A10EC0208060102020500000000FFFFFF00FFFF000209060102020500000000FFFFFF00FFFF00AEBB',
    ],
    [
        'freezer_setpoint',
        '1',
        'AA2FF017FFFF05FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF96BB',
        'AA2A10EC0209060102020500000000FFFFFF00FFFF000209050102020500000000FFFFFF00FFFF00AEBB',
    ],
    [
        'express_freeze',
        'ON',
        'AA2FF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEABB',
        'AA2A10EC0209060102020500000000FFFFFF00FFFF000209060202020500000000FFFFFF00FFFF00A8BB',
    ],
    [
        'express_freeze',
        'OFF',
        'AA2FF017FFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB',
        'AA2A10EC0209060202020500000000FFFFFF00FFFF000209060102020500000000FFFFFF00FFFF00A8BB',
    ],
    [
        'smart_learner',
        'ON',
        'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB',
        'AA2A10EC0209060102020500000000FFFFFF00FFFF000209060102020500000000FFFFFF00FFFF01A8BB',
    ],
    [
        'sabbath_mode',
        'ON',
        'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB',
        'AA2A10EC0209060102020500000000FFFFFF00FFFF010209060102020500000000FFFFFF01FFFF01AABB',
    ],
    [
        'sabbath_mode',
        'OFF',
        'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFE8BB',
        'AA2A10EC0209060102020500000000FFFFFF01FFFF010209060102020500000000FFFFFF00FFFF01AABB',
    ],
    [
        'smart_grid',
        'Not In Use',
        'AA2FF017FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFE8BB',
        'AA2A10EC0209060102020500000000FFFFFF00FFFF010209060102000500000000FFFFFF00FFFF01A9BB',
    ],
    [
        'smart_grid',
        'Seasonal Energy Saver',
        'AA2FF017FFFFFFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEABB',
        'AA2A10EC0209060102000500000000FFFFFF00FFFF010209060102020500000000FFFFFF00FFFF01A9BB',
    ],
]

function setup() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    const feed = (packet: string) => thinq.emit('data', buf(packet))
    const props = () => ha.devices[DEVICE_ID].properties
    const components = () => ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
    return { thinq, dev, feed, props, components }
}

describe(MODEL_ID, () => {
    test('start() sends the same status query as the cloud', () => {
        const { thinq, dev } = setup()
        dev.start()
        assert.equal(hex(thinq.outbox[thinq.outbox.length - 1]), START_QUERY)
    })

    test('decodes the initial status', () => {
        const { feed, props } = setup()
        feed(INITIAL)
        const expected = {
            fridge_setpoint: 35,
            freezer_setpoint: 0,
            express_freeze: 'OFF',
            sabbath_mode: 'OFF',
            smart_learner: 'ON',
            smart_grid: 'Seasonal Energy Saver',
            water_filter_months: 5,
            water_filter: 'OFF',
            fridge_door: 'OFF',
            freezer_door: 'OFF',
        }
        for (const [prop, value] of Object.entries(expected)) assert.equal(props()[prop], value, prop)
    })

    for (const [prop, value, command, report] of CHANGES) {
        test(`${prop} = ${value} matches the cloud's command and the resulting report`, () => {
            const { thinq, dev, feed, props } = setup()
            feed(INITIAL)
            thinq.resetRecorder()
            dev.setProperty(prop, value)
            assert.deepEqual(thinq.outbox.map(hex), [command])

            feed(report)
            assert.equal(String(props()[prop]), value)
        })
    }

    test('door events identify the compartment, the aggregate only confirms both are closed', () => {
        const { feed, props } = setup()
        feed(INITIAL)
        feed(ANY_DOOR_OPEN)
        assert.equal(props().fridge_door, 'OFF')
        feed(FRIDGE_DOOR_OPEN)
        assert.equal(props().fridge_door, 'ON')
        assert.equal(props().freezer_door, 'OFF')
        feed(FRIDGE_DOOR_CLOSED)
        assert.equal(props().fridge_door, 'OFF')

        feed(FREEZER_DOOR_OPEN)
        assert.equal(props().freezer_door, 'ON')
        assert.equal(props().fridge_door, 'OFF')
        feed(FREEZER_DOOR_CLOSED)
        assert.equal(props().freezer_door, 'OFF')

        feed(FRIDGE_DOOR_OPEN)
        feed(ALL_DOORS_CLOSED)
        assert.equal(props().fridge_door, 'OFF')
    })

    // Not captured: the unit byte is flipped in a real report. The tables come from the modelJson.
    test('Celsius uses the nonlinear tables in both directions', () => {
        const { thinq, dev, feed, props, components } = setup()
        const celsius = buf(INITIAL)
        celsius[4 + 2] = 7 // freezer
        celsius[4 + 8] = 1 // unit
        thinq.emit('data', celsius)

        assert.equal(components().fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(props().fridge_setpoint, 2)
        assert.equal(props().freezer_setpoint, -18)

        thinq.resetRecorder()
        dev.setProperty('fridge_setpoint', '4')
        const setting = thinq.outbox[0].subarray(4)
        assert.equal(setting[1], 5)
        assert.equal(setting[8], 1)
        feed(INITIAL)
        assert.equal(components().fridge_setpoint.unit_of_measurement, '°F')
    })

    test('does not send setpoints before the unit is known, or values outside the tables', () => {
        const { thinq, dev, feed } = setup()
        thinq.resetRecorder()
        dev.setProperty('fridge_setpoint', '35')
        feed(INITIAL)
        dev.setProperty('fridge_setpoint', '32')
        dev.setProperty('freezer_setpoint', '6')
        dev.setProperty('freezer_setpoint', '0.5')
        dev.setProperty('smart_grid', 'Peak Energy Saver')
        assert.equal(thinq.outbox.length, 0)
    })

    test('energy saving starting and stopping', () => {
        const { feed, props } = setup()
        feed('AA2A10EC0209060102020500000000FFFFFF00FFFF010209060102020500000100FFFFFF00FFFF01AABB')
        assert.equal(props().energy_saving, 'ON')
        feed('AA2A10EC0209060102020500000100FFFFFF00FFFF010209060102020500000000FFFFFF00FFFF01AABB')
        assert.equal(props().energy_saving, 'OFF')
    })
})
