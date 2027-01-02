import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2RES2VE61PFB2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2RES2VE61PFB2'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '1.0' }

// All frames were captured through the bridge from a GSXE80PYBD, with the LG app driving the changes.
// Initial status: panel at 3°C / -23°C, doors closed, AI Saving Mode on Balanced Saving.
const INITIAL =
    'aa6510eb0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff0001010101dfbb'

const CONTROLS = [
    {
        prop: 'fridge_setpoint',
        value: '4',
        state: 4,
        command:
            'aa7ef017ff04ffffffffffff01ffffffffffffffffffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbabb',
        response:
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010204090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
    },
    {
        prop: 'fridge_setpoint',
        value: '3',
        state: 3,
        command:
            'aa7ef017ff05ffffffffffff01ffffffffffffffffffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffa5bb',
        response:
            'aac410ec0204090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
    },
    {
        prop: 'freezer_setpoint',
        value: '-22',
        state: -22,
        command:
            'aa7ef017ffff08ffffffffff01ffffffffffffffffffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffa6bb',
        response:
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205080102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
    },
    {
        prop: 'freezer_setpoint',
        value: '-23',
        state: -23,
        command:
            'aa7ef017ffff09ffffffffff01ffffffffffffffffffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffa1bb',
        response:
            'aac410ec0205080102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
    },
    {
        prop: 'express_freeze',
        value: 'ON',
        state: 'ON',
        command:
            'aa7ef017ffffff02ffffffffffffffffffffffffffffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbebb',
        response:
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090202000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010100003cbb',
    },
    {
        prop: 'express_freeze',
        value: 'OFF',
        state: 'OFF',
        command:
            'aa7ef017ffffff01ffffffffffffffffffffffffffffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbfbb',
        response:
            'aac410ec0205090202000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010100000205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
    },
    {
        prop: 'express_cool',
        value: 'ON',
        state: 'ON',
        command:
            'aa7ef017ffffffffffffffffffffffffffffffff01ffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbfbb',
        response:
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010100ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010100003cbb',
    },
    {
        prop: 'express_cool',
        value: 'OFF',
        state: 'OFF',
        command:
            'aa7ef017ffffffffffffffffffffffffffffffff00ffffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbcbb',
        response:
            'aac410ec0205090102000600010001ffffff00010100ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010100000205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
    },
]

const SMART_LEARNER_ON =
    'aa7ef017ffffffffffffffffffffffffffffffffff01ffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbfbb'
const SMART_LEARNER_OFF =
    'aa7ef017ffffffffffffffffffffffffffffffffff00ffffff000000ffff00ffffffff00ffffffffffffffffff00ffffff1effffffffffffffffffffffffffffffffffffffffffffffff0affffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff00ffffffffffffffffffffffffffffffffffbcbb'
const SAVING_OFF = 'aa15f010070d0000000000000000000000000086bb'
const SAVING_BALANCED = 'aa15f010070d0100000000000000000000000081bb'
const SAVING_MAX = 'aa15f010070d0200000000000000000000000080bb'

const DOOR_OPEN =
    'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000601010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013ebb'
const DOOR_CLOSED =
    'aac410ec0205090102000601010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013ebb'

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id, prop, value) => {
        if (id === DEVICE_ID) dev.setProperty(prop, value)
    })
    const receive = (frame: string) => thinq.emit('data', buf(frame))
    const state = () => ha.devices[DEVICE_ID].properties
    const command = (prop: string, value: string) => {
        thinq.resetRecorder()
        ha.setProperty(DEVICE_ID, prop, 'command', value)
        return thinq.outbox.map((frame) => hex(frame).toLowerCase())
    }
    return { ha, thinq, dev, receive, state, command }
}

describe(MODEL_ID, () => {
    test('status request matches the one the cloud sends', () => {
        const { thinq, dev } = makeDevice()
        dev.start()
        assert.deepEqual(thinq.outbox.map(hex), ['AA0EF0ED1211010000010400EBBB'])
    })

    test('initial status agrees with the panel and the app', () => {
        const { receive, state } = makeDevice()
        receive(INITIAL)
        assert.equal(state().fridge_setpoint, 3)
        assert.equal(state().freezer_setpoint, -23)
        assert.equal(state().door, 'OFF')
        assert.equal(state().express_cool, 'OFF')
        assert.equal(state().express_freeze, 'OFF')
        assert.equal(state().smart_learner, 'OFF')
        assert.equal(state().ai_saving_mode, 'Balanced Saving')
        assert.equal(state().ai_saving_running, 'ON')
        assert.equal(state().night_view, 'Custom')
        assert.equal(state().water_filter_months, 6)
        assert.equal(state().water_filter_status, 'Replace')
    })

    test('setpoints and express modes send what the app sends and follow the replies', () => {
        const { receive, state, command } = makeDevice()
        receive(INITIAL)
        for (const { prop, value, state: expected, command: sent, response } of CONTROLS) {
            assert.deepEqual(command(prop, value), [sent], `${prop} ${value}`)
            receive(response)
            assert.equal(state()[prop], expected, `${prop} ${value}`)
        }
    })

    test('the door sensor follows the aggregate flag', () => {
        const { receive, state } = makeDevice()
        receive(DOOR_OPEN)
        assert.equal(state().door, 'ON')
        receive(DOOR_CLOSED)
        assert.equal(state().door, 'OFF')
    })

    test('AI Saving Mode commands and states', () => {
        const { receive, state, command } = makeDevice()
        receive(INITIAL)
        assert.deepEqual(command('ai_saving_mode', 'Max Saving'), [SAVING_MAX])
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010102013ebb',
        )
        assert.equal(state().ai_saving_mode, 'Max Saving')

        assert.deepEqual(command('ai_saving_mode', 'Balanced Saving'), [SAVING_BALANCED])
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010102010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013ebb',
        )
        assert.equal(state().ai_saving_mode, 'Balanced Saving')

        assert.deepEqual(command('ai_saving_mode', 'Off'), [SAVING_OFF])
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff000100ff0033bb',
        )
        assert.equal(state().ai_saving_mode, 'Off')
        assert.equal(state().ai_saving_running, 'OFF')

        assert.deepEqual(command('ai_saving_mode', 'bogus'), [])
    })

    test('an express mode pauses AI Saving without losing the selected mode', () => {
        const { receive, state } = makeDevice()
        receive(INITIAL)
        receive(CONTROLS[4].response)
        assert.equal(state().express_freeze, 'ON')
        assert.equal(state().ai_saving_mode, 'Balanced Saving')
        assert.equal(state().ai_saving_running, 'OFF')
        receive(CONTROLS[5].response)
        assert.equal(state().ai_saving_running, 'ON')
    })

    test('Smart Learner turns AI Saving off first, as the app does', () => {
        const { receive, state, command } = makeDevice()
        receive(INITIAL)
        assert.deepEqual(command('smart_learner', 'ON'), [SAVING_OFF, SMART_LEARNER_ON])
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff000100ff0033bb',
        )
        assert.equal(state().ai_saving_mode, 'Off')
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff000100ff000205090102000600010001ffffff00010001ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff000100ff0036bb',
        )
        assert.equal(state().smart_learner, 'ON')

        // already off: nothing to turn off
        assert.deepEqual(command('smart_learner', 'ON'), [SMART_LEARNER_ON])

        assert.deepEqual(command('smart_learner', 'OFF'), [SMART_LEARNER_OFF])
        receive(
            'aac410ec0205090102000600010001ffffff00010001ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff000100ff000205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff000100ff0036bb',
        )
        assert.equal(state().smart_learner, 'OFF')
    })

    test('night view follows the mode set in the app', () => {
        const { receive, state } = makeDevice()
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02150101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02160101ff000000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013dbb',
        )
        assert.equal(state().night_view, 'Off')
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02160101ff000000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02170101ff020000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013cbb',
        )
        assert.equal(state().night_view, 'Sunset to sunrise')
        receive(
            'aac410ec0205090102000600010001ffffff00010000ffffffffff00ff02170101ff020000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101010205090102000600010001ffffff00010000ffffffffff00ff02180101ff030000ff00ffffffffff01ff00ffffffffffffffffffffffffffffffffffffffff0078ff0000ffffffffffffffffffffffffffffffff0005ffffffff00010101013bbb',
        )
        assert.equal(state().night_view, 'Custom')
    })

    test('energy reports add up', () => {
        const { receive, state } = makeDevice()
        receive(INITIAL)
        // 8 and 13 Wh
        receive('aa0910af0f0008dcbb')
        receive('aa0910af0f000ddbbb')
        assert.equal(state().energy, 21)
    })

    test('door usage is counted per compartment', () => {
        const { receive, state } = makeDevice()
        receive(INITIAL)
        receive('aa2c10c5090601000400001202000000000003000000000211004000012812000000000013000000002cf6bb')
        const before = { ...state() }
        // in between: fridge door, Door-in-Door and freezer door, opened once each for about 9 s
        receive('aa2c10c50a06010002000014020000000000030001000003110010000138120000000000130008000034c3bb')
        const grew = (prop: string) => Number(state()[prop]) - Number(before[prop])
        assert.equal(grew('fridge_door_openings'), 2)
        assert.equal(grew('fridge_door_open_time'), 16)
        assert.equal(grew('freezer_door_openings'), 1)
        assert.equal(grew('freezer_door_open_time'), 8)
    })
})
