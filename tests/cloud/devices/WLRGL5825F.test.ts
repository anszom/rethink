import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/WLRGL5825F'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'WLRGL5825F'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '20160616' }

// Captured from an LRGL5825F (US, °F) while operating it from its own panel.
const IDLE =
    'AA4440EB0000000000000000000000000000000E0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000072BB'
const DOOR_OPEN =
    'AA8240EC0000000000000000000000000000000E000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000080000000E0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000029BB'
const BURNER_ON =
    'AA8240EC0000000000000000000000000000000E0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000001000100000000000000000000000000000000000000000000003BBB'
const TIMER_5_00 =
    'AA8240EC0000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000500060000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000032BB'
const TIMER_4_59 =
    'AA8240EC00000000000000000000000000050006000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003B04000600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000FDBB'
const TIMER_11_59 =
    'AA8240EC0000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000003B0B0600000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000FDBB'
const BAKE_350F =
    'AA8240EC00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000101000000015E0000000000000000230000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000089BB'
const PREHEATED_350F =
    'AA8240EC0101000000015E000000000000000023000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000201000000015E015E000000000000230000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000095BB'
const OVEN_OFF =
    'AA8240EC0201000000015E015E00000000000023000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000E000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001FBB'

describe(MODEL_ID, () => {
    beforeEach(() => mock.timers.enable({ apis: ['Date', 'setInterval'], now: 0 }))
    afterEach(() => mock.timers.reset())

    function setup() {
        const ha = new MockHAConnection()
        const thinq = new MockThinq2Device(DEVICE_ID, META)
        const dev = new DUT(ha.asConnection(), thinq, META)
        const unit = () => (ha.devices[DEVICE_ID].config!.components as any).oven_set_temperature.unit_of_measurement
        return { thinq, dev, unit, props: () => ha.devices[DEVICE_ID].properties }
    }

    test('idle', () => {
        const { thinq, props } = setup()
        thinq.emit('data', buf(IDLE))
        assert.equal(props().oven_status, 'Initial')
        assert.equal(props().oven_mode, 'None')
        assert.equal(props().oven_door, 'OFF')
        assert.equal(props().cooktop_status, 'OFF')
        assert.equal(props().oven_set_temperature, 'None')
    })

    test('door and cooktop', () => {
        const { thinq, props } = setup()
        thinq.emit('data', buf(DOOR_OPEN))
        assert.equal(props().oven_door, 'ON')
        thinq.emit('data', buf(BURNER_ON))
        assert.equal(props().oven_door, 'OFF')
        assert.equal(props().cooktop_status, 'ON')
    })

    test('bake at 350°F, through to the end of preheating and off', () => {
        const { thinq, props, unit } = setup()
        thinq.emit('data', buf(BAKE_350F))
        assert.equal(props().oven_status, 'Preheating')
        assert.equal(props().oven_mode, 'Bake')
        assert.equal(props().oven_set_temperature, 350)
        assert.equal(props().oven_current_temperature, 'None')
        assert.equal(unit(), '°F')

        thinq.emit('data', buf(PREHEATED_350F))
        assert.equal(props().oven_status, 'Cooking')
        assert.equal(props().oven_current_temperature, 350)

        thinq.emit('data', buf(OVEN_OFF))
        assert.equal(props().oven_status, 'Initial')
        assert.equal(props().oven_set_temperature, 'None')
    })

    test('temperatures in °C (synthetic, the top bit is the unit)', () => {
        const { dev, props, unit } = setup()
        const record = Buffer.alloc(62)
        record.set([0x01, 0x01, 0, 0, 0, 0x80, 0xaf, 0x00, 0x71])
        dev.publishStatus(record)
        assert.equal(props().oven_set_temperature, 175)
        assert.equal(props().oven_current_temperature, 113)
        assert.equal(unit(), '°C')
        dev.drop()
    })

    test('kitchen timer', () => {
        const { thinq, props } = setup()
        thinq.emit('data', buf(TIMER_5_00))
        assert.equal(props().timer_finish, '1970-01-01T00:05:00.000Z')
        mock.timers.tick(2000)
        thinq.emit('data', buf(TIMER_4_59))
        assert.equal(props().timer_finish, '1970-01-01T00:05:00.000Z')
        thinq.emit('data', buf(IDLE))
        assert.equal(props().timer_finish, 'None')
        mock.timers.setTime(0)
        thinq.emit('data', buf(TIMER_11_59))
        assert.equal(props().timer_finish, '1970-01-01T11:59:00.000Z')
    })

    test('asks for the status every 30 s, only while the oven is on', () => {
        const { thinq, dev } = setup()
        thinq.emit('data', buf(IDLE))
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 0)
        thinq.emit('data', buf(BAKE_350F))
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 2)
        thinq.emit('data', buf(OVEN_OFF))
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 2)
        thinq.emit('data', buf(BAKE_350F))
        dev.drop()
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 2)
    })
})
