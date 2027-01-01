import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import Device from '@/cloud/devices/RAC_056905_WW'
import { MockHAConnection, MockThinq2Device } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'
import { build, parse } from '@/util/tlv'
import * as T from '@/cloud/devices/ac/tags'

function report(...events: [number, number][]) {
    const body = build(events.map(([t, v]) => ({ t, v })))
    return Buffer.from([0, 0, 4, 0, 0, 0, 0x87, 2, 4, 0, body.length, ...body, 0, 0])
}

function fixture(t: TestContext, checksum = 0x4e28, version = 0x690457) {
    enableMockTimers(t)
    const ha = new MockHAConnection()
    const meta = { modelId: 'RAC_056905_WW', modelName: 'TEST' }
    const unit = new MockThinq2Device('fixture', meta)
    const dev = new Device(ha.asConnection(), unit, meta)
    t.after(() => dev.drop())
    ha.on('setProperty', (_id: string, prop: string, val: string) => dev.setProperty(prop, val))
    unit.inject(
        report(
            [T.CAPS_EEPROM_CHECKSUM, checksum],
            [T.CAPS_FIRMWARE_VERSION, version],
            [T.CAPS_RAC_MODE, 7],
            [T.CAPS_RESERVE, 7],
            [T.CAPS_OP_MODES, 119],
            [T.CAPS_FAN_MODES, 380],
        ),
    )
    const state = report(
        [T.OP_MODE, 4],
        [T.POWER, 0],
        [T.WIND_STRENGTH, 2],
        [T.TEMP_CURRENT, 47],
        [T.TEMP_TARGET, 49],
        [T.AIRCLEAN, 0],
        [T.START_TIMER, 0],
        [T.STOP_TIMER, 0],
        [T.ERROR_CODE, 0],
        [T.FAN_RPM, 0],
    )
    unit.inject(state)
    tickMockTimers(t, 6000)
    unit.inject(state)
    unit.resetRecorder()
    const writes = () => unit.outbox.flatMap((b) => parse(b.subarray(11, -2))).map(({ t, v }) => [t, v])
    const set = (val: string) => ha.setProperty('fixture', 'airclean', 'command', val)
    const read = () => ha.getProperty('fixture', 'airclean', 'state')
    return { unit, read, set, writes }
}

test('repeated timer starts leave observed Air Purify settings alone', (t) => {
    const { unit, read, writes } = fixture(t)
    for (const previous of [0, 1]) {
        unit.inject(report([T.POWER, 1], [T.AIRCLEAN, previous]))
        assert.equal(read(), previous ? 'ON' : 'OFF')
        unit.inject(report([T.POWER, 0]))
        unit.inject(report([T.STOP_TIMER, 2], [T.START_TIMER, 1]))
        // The timer expiry reports power on and clears the start timer before Air Purify is reported.
        unit.inject(report([T.POWER, 1], [T.START_TIMER, 0]))
        unit.inject(report([T.AIRCLEAN, previous]))
        unit.inject(report([T.POWER, 0], [T.STOP_TIMER, 0]))
        unit.inject(report([T.AIRCLEAN, previous], [T.POWER, 1]))
        unit.inject(report([T.POWER, 0]))
    }
    assert.deepEqual(writes(), [])
})

test('apply the last explicit standby choice once, without starting the unit', (t) => {
    const { unit, set, writes } = fixture(t)
    set('OFF')
    set('ON')
    assert.deepEqual(writes(), [])
    unit.inject(report([T.POWER, 1]))
    assert.deepEqual(writes(), [[T.AIRCLEAN, 1]])
    unit.inject(report([T.AIRCLEAN, 1]))
    unit.inject(report([T.OP_MODE, 0]))
    unit.inject(report([T.POWER, 0]))
    unit.inject(report([T.POWER, 1]))
    assert.deepEqual(writes(), [[T.AIRCLEAN, 1]])
})

test('running commands still work and do not become future requests', (t) => {
    const { unit, set, writes, read } = fixture(t)
    unit.inject(report([T.POWER, 1]))
    set('ON')
    unit.inject(report([T.AIRCLEAN, 1]))
    assert.equal(read(), 'ON')
    set('OFF')
    unit.inject(report([T.AIRCLEAN, 0]))
    assert.equal(read(), 'OFF')
    unit.inject(report([T.POWER, 0]))
    unit.inject(report([T.POWER, 1]))
    assert.deepEqual(writes(), [
        [T.AIRCLEAN, 1],
        [T.AIRCLEAN, 0],
    ])
})

for (const [checksum, version] of [
    [0x4dfa, 0x690457],
    [0x4e28, 0x690409],
]) {
    test(`other revision ${checksum}/${version} retains the existing power-on policy`, (t) => {
        const { unit, writes } = fixture(t, checksum, version)
        unit.inject(report([T.POWER, 1]))
        unit.inject(report([T.AIRCLEAN, 1]))
        unit.inject(report([T.POWER, 0]))
        unit.inject(report([T.POWER, 1]))
        assert.deepEqual(writes(), [[T.AIRCLEAN, 1]])
    })
}

for (const powerFirst of [true, false]) {
    test(`honor fresh startup reports with power ${powerFirst ? 'first' : 'last'}`, (t) => {
        const { unit, set, writes, read } = fixture(t)
        const start = (value: number) =>
            unit.inject(
                powerFirst ? report([T.POWER, 1], [T.AIRCLEAN, value]) : report([T.AIRCLEAN, value], [T.POWER, 1]),
            )
        start(1)
        assert.equal(read(), 'ON')
        unit.inject(report([T.POWER, 0]))
        set('OFF')
        start(0)
        assert.equal(read(), 'OFF')
        assert.deepEqual(writes(), [], 'the same report already confirmed the requested state')
        unit.inject(report([T.POWER, 0]))
        set('OFF')
        start(1)
        assert.deepEqual(writes(), [[T.AIRCLEAN, 0]], 'a conflicting report must not erase the request')
        unit.inject(report([T.AIRCLEAN, 0]))
        assert.equal(read(), 'OFF')
    })
}

test('standby reports cannot satisfy a queued request for a future start', (t) => {
    const { unit, set, writes } = fixture(t)
    set('OFF')
    unit.inject(report([T.AIRCLEAN, 0]))
    unit.inject(report([T.POWER, 1]))
    assert.deepEqual(writes(), [[T.AIRCLEAN, 0]])
})
