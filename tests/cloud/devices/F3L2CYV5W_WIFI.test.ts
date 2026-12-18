import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F3L2CYV5W_WIFI'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq1Device } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'F3L2CYV5W_WIFI'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID }

// Captured from a WM3700HWA in bridge mode while operating it from its own panel.
const JUST_ON = 'BQAAAAAAAAAAAAAAAAAAAAAAAQA7MgAA'
const OFF = 'AAABAAD+AAAAAAAAAAAAAAAAAQU7MgAA'
const NORMAL = 'BQEFAQUGAAMEBAIAAAAAAAAAAQA7MgAA'
const HEAVY_DUTY_EXTRA_RINSE = 'BQIeAh4FAAUFBBIAAABAAAAAAQA7MgAA'
const PRE_WASH = 'BQEUARQGAAMEBAIAAAAIAAAAAQA7MgAA'
const COLD_WASH = 'BQEZARkGAAMEAgIAAAAAEAAAAQA7MgAA'
const NO_SPIN = 'BQA1ADUGAAMBBgIAAAAAAAAAAQA7MgAA'
const REMOTE_START = 'BQEFAQUGAAMEBgIAAAAAgAAAAQA7MgAA'

// One Speed Wash, paused and resumed along the way
const WASHING = 'FwAPAA8LAAEFBAEAAAAAAAIAAAU7MgAH'
const RINSING = 'HgAMAA8LAAAFBAEAAAAAAAIAJBc7MgAH'
const PAUSED_LOCKED = 'BgAMAA8LAAAFBAEAAAAAAAIAJB47MgAH'
const PAUSED_UNLOCKED = 'BgAMAA8LAAAFBAEAAAAAAAAAJB47MgAH'
const SPINNING = 'KAAJAA8LAAAFAAAAAAAAAAIAKB47MgAH'
const END_LOCKED = 'PAABAAD+AAAAAAAAAAAAAAIAQCg7MwAA'
const END_UNLOCKED = 'PAABAAD+AAAAAAAAAAAAAAAAQCg7MwAA'
// Tub Clean, started and then paused from Home Assistant
const PAUSED_REMOTE_START = 'BgEaAR0BAAADAAIAAAAEgAIABRc7MwAB'
const TUB_CLEAN_START = 'AQADAAAAAAQAIA0AAAAAAAAAAAAA'

// [course, minutes, soil, spin, temperature, steam, status], one per dial position
const DIAL: [string, number, string, string, string, string, string][] = [
    ['Bright Whites', 72, 'Normal', 'High', 'Hot', 'OFF', 'BQEMAQwHAAMEBgMAAAAAAAAAAAA7MgAA'],
    ['Perm. Press', 59, 'Normal', 'Medium', 'Warm', 'OFF', 'BQA7ADsIAAMDBAIAAAAAAAAAAAA7MgAA'],
    ['Delicates', 41, 'Normal', 'Medium', 'Cold', 'OFF', 'BQApACkJAAMDAgIAAAAAAAAAAAA7MgAH'],
    ['Towels', 61, 'Normal', 'Extra High', 'Warm', 'OFF', 'BQEBAQEKAAMFBAMAAAAAAAAAAAA7MgAA'],
    ['Speed Wash', 15, 'Light', 'Extra High', 'Hot', 'OFF', 'BQAPAA8LAAEFBgEAAAAAAAAAAAA7MgAH'],
    ['Downloaded', 35, 'Light', 'Low', 'Cold', 'OFF', 'BQAjACMMAAECAgIAAAAAAAAAAAA7MgoH'],
    ['Tub Clean', 89, 'None', 'Medium', 'None', 'ON', 'BQEdAR0BAAADAAIAAAAEAAAAAAA7MgAA'],
    ['Allergiene', 129, 'None', 'High', 'None', 'ON', 'BQIJAgkCAAAEAAIAAAAEAAAAAAA7MgAA'],
    ['Sanitary', 116, 'Normal', 'High', 'Extra Hot', 'OFF', 'BQE4ATgDAAMEBwMAAAAAAAAAAAA7MgAA'],
    ['Bedding', 56, 'Normal', 'Medium', 'Warm', 'OFF', 'BQA4ADgEAAMDBAIAAAAAAAAAAQA7MgAH'],
    ['Heavy Duty', 141, 'Heavy', 'Extra High', 'Warm', 'OFF', 'BQIVAhUFAAUFBAIAAAAAAAAAAQA7MgAA'],
]

function setup() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq1Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    const receive = (status: string) => {
        dev.onStatus(Buffer.from(status, 'base64'))
        return ha.devices[DEVICE_ID].properties
    }
    return Object.assign(receive, { dev, thinq })
}

describe(MODEL_ID, () => {
    test('switched on, no course selected', () => {
        const props = setup()(JUST_ON)
        assert.equal(props.status, 'Initial')
        assert.equal(props.course, 'None')
        assert.equal(props.error, 'OK')
        assert.equal(props.tub_clean_count, 50)
    })

    test('off', () => {
        const props = setup()(OFF)
        assert.equal(props.status, 'Off')
        assert.equal(props.remaining_time, 0)
        assert.equal(props.course, 'None')
    })

    test('Normal', () => {
        const props = setup()(NORMAL)
        assert.equal(props.course, 'Normal')
        assert.equal(props.remaining_time, 65)
        assert.equal(props.initial_time, 65)
        assert.equal(props.soil, 'Normal')
        assert.equal(props.spin, 'High')
        assert.equal(props.temperature, 'Warm')
        assert.equal(props.extra_rinse, 'OFF')
    })

    test('Heavy Duty with Extra Rinse', () => {
        const props = setup()(HEAVY_DUTY_EXTRA_RINSE)
        assert.equal(props.course, 'Heavy Duty')
        assert.equal(props.remaining_time, 150)
        assert.equal(props.soil, 'Heavy')
        assert.equal(props.spin, 'Extra High')
        assert.equal(props.temperature, 'Warm')
        assert.equal(props.extra_rinse, 'ON')
        assert.equal(props.steam, 'OFF')
        assert.equal(props.remote_start, 'OFF')
    })

    for (const [course, minutes, soil, spin, temperature, steam, status] of DIAL) {
        test(course, () => {
            const props = setup()(status)
            assert.equal(props.course, course)
            assert.equal(props.remaining_time, minutes)
            assert.equal(props.soil, soil)
            assert.equal(props.spin, spin)
            assert.equal(props.temperature, temperature)
            assert.equal(props.steam, steam)
        })
    }

    test('options', () => {
        const receive = setup()
        assert.equal(receive(PRE_WASH).pre_wash, 'ON')
        assert.equal(receive(COLD_WASH).pre_wash, 'OFF')
        assert.equal(receive(COLD_WASH).cold_wash, 'ON')
        assert.equal(receive(NO_SPIN).spin, 'No Spin')
        assert.equal(receive(REMOTE_START).remote_start, 'ON')
        assert.equal(receive(NORMAL).remote_start, 'OFF')
    })

    test('a whole wash', () => {
        const receive = setup()
        const expected: [string, string, number, string][] = [
            [WASHING, 'Running', 15, 'OFF'],
            [RINSING, 'Rinsing', 12, 'OFF'],
            [PAUSED_LOCKED, 'Paused', 12, 'OFF'],
            [PAUSED_UNLOCKED, 'Paused', 12, 'ON'],
            [SPINNING, 'Spinning', 9, 'OFF'],
            [END_LOCKED, 'End', 0, 'OFF'],
            [END_UNLOCKED, 'End', 0, 'ON'],
        ]
        for (const [status, state, minutes, unlocked] of expected) {
            const props = receive(status)
            assert.equal(props.status, state)
            assert.equal(props.remaining_time, minutes)
            assert.equal(props.door_lock, unlocked)
        }
        assert.equal(receive(END_UNLOCKED).tub_clean_count, 51)
    })

    test('start needs Remote Start, and sends what is on the panel', () => {
        const receive = setup()
        const start = () => {
            receive.thinq.resetRecorder()
            receive.dev.setProperty('start', 'PRESS')
            return receive.thinq.sent
        }
        assert.deepEqual(start(), [])
        assert.equal(receive(NORMAL).start_available, 'offline')
        assert.deepEqual(start(), [])

        assert.equal(receive(REMOTE_START).start_available, 'online')
        const [sent] = start() as { Cmd: string; CmdOpt: string; Value: string; Data: string }[]
        assert.deepEqual([sent.Cmd, sent.CmdOpt, sent.Value], ['Control', 'Operation', 'Start'])
        assert.deepEqual(
            [...Buffer.from(sent.Data, 'base64')],
            [6, 3, 4, 6, 0, 0, 0, 0, 0, 0x20, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        )

        for (const status of [WASHING, PAUSED_UNLOCKED, END_UNLOCKED, OFF]) {
            assert.equal(receive(status).start_available, 'offline')
            assert.deepEqual(start(), [])
        }
    })

    test('pause is only sent during a wash', () => {
        const receive = setup()
        receive.thinq.resetRecorder()
        for (const status of [NORMAL, PAUSED_LOCKED, END_LOCKED, OFF]) {
            assert.equal(receive(status).pause_available, 'offline')
            receive.dev.setProperty('pause', 'PRESS')
        }
        assert.deepEqual(receive.thinq.sent, [])

        assert.equal(receive(WASHING).pause_available, 'online')
        receive.dev.setProperty('pause', 'PRESS')
        assert.deepEqual(receive.thinq.sent, [
            { Cmd: 'Control', CmdOpt: 'Operation', Value: 'Stop', Format: 'B64', Data: '' },
        ])
    })

    test('a paused wash can be resumed while Remote Start is on', () => {
        const receive = setup()
        const props = receive(PAUSED_REMOTE_START)
        assert.equal(props.start_available, 'online')
        assert.equal(props.pause_available, 'offline')
        receive.thinq.resetRecorder()
        receive.dev.setProperty('start', 'PRESS')
        assert.equal((receive.thinq.sent[0] as { Data: string }).Data, TUB_CLEAN_START)
    })
})
