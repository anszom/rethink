import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/WLRGL5823S'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'WLRGL5823S'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '20160616' }

// Captured from an LRGL5823S (US, °F). The idle frame and the timed-cook frames are verbatim from
// the device's MQTT stream; the armed frame's status block is the observed record (only byte 15
// set to 0x01, as seen right after pressing Remote Start), framed with the regular checksum.
const IDLE =
    'AA4440EB0000000000000000000000000000000E0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000072BB'
const ARMED_EC =
    'AA8240EC0000000000000000000000000000000E00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000032BB'
const TIMED_PREHEAT_16_55 =
    'AA4440EB0181371000015E0000000000000000230000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000031BB'
const TIMED_PREHEAT_16_24 =
    'AA4440EB0181181000015E0000000000000000230000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010BB'
const TIMED_PREHEAT_EC =
    'AA8240EC0181181000015E0000000000000000230000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001813B0F00015E0000000000000000230000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000087BB'
const ACK_OK = 'AA084000430060BB'

// [property, value, the command frame] — the same preference payload as the sibling models
const SETTINGS: [string, string, string][] = [
    ['beeper_volume', 'Mute', 'AA15F043210E8080808080008080008080FF8075BB'],
    ['beeper_volume', 'Low', 'AA15F043210E8080808080008080018080FF8074BB'],
    ['beeper_volume', 'High', 'AA15F043210E8080808080008080028080FF8077BB'],
    ['preheat_alarm_light', 'OFF', 'AA15F043210E8080808080008000808080FF8075BB'],
    ['preheat_alarm_light', 'ON', 'AA15F043210E8080808080008001808080FF8074BB'],
    ['auto_conversion', 'OFF', 'AA15F043210E8080800080008080808080FF8075BB'],
    ['auto_conversion', 'ON', 'AA15F043210E8080800180008080808080FF8074BB'],
]
const CLOCK_12H_7_16_PM = 'AA15F043210E0710018080008080808080FF806DBB'
const CLOCK_24H_19_17 = 'AA15F043210E1311008080008080808080FF8011BB'
// Remote starts as commanded by this driver and accepted by a live unit (Bake 350 °F, 20 min / no time limit)
const START_BAKE_350_20 = 'AA13F043200B0100000000015E00140000DABB'
const START_BAKE_350_NO_TIME = 'AA13F043200B0100000000015E000000002EBB'
const CANCEL = 'AA07F04400B0BB'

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
        assert.equal(props().remote_start, 'OFF')
        assert.equal(props().cook_time, 'None')
    })

    test('Remote Start armed flag', () => {
        const { thinq, props } = setup()
        thinq.emit('data', buf(ARMED_EC))
        assert.equal(props().remote_start, 'ON')
        thinq.emit('data', buf(IDLE))
        assert.equal(props().remote_start, 'OFF')
    })

    test('timed remote start reports the 0x80 mode flag masked and the cook time counting down', () => {
        const { thinq, props } = setup()
        thinq.emit('data', buf(TIMED_PREHEAT_16_55))
        assert.equal(props().oven_status, 'Preheating')
        assert.equal(props().oven_mode, 'Bake')
        assert.equal(props().oven_set_temperature, 350)
        assert.equal(props().cook_time, 16 * 60 + 55)
        thinq.emit('data', buf(TIMED_PREHEAT_16_24))
        assert.equal(props().cook_time, 16 * 60 + 24)
        thinq.emit('data', buf(TIMED_PREHEAT_EC))
        assert.equal(props().cook_time, 15 * 60 + 59)
    })

    test('a command acknowledgement is not decoded as a status', () => {
        const { thinq, props } = setup()
        thinq.emit('data', buf(ACK_OK))
        assert.equal(props().oven_status, undefined)
    })

    test('asks for the status every 30 s, only while the oven is on', () => {
        const { thinq } = setup()
        thinq.emit('data', buf(IDLE))
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 0)
        thinq.emit('data', buf(TIMED_PREHEAT_16_55))
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 2)
        thinq.emit('data', buf(IDLE))
        mock.timers.tick(60_000)
        assert.equal(thinq.outbox.length, 2)
    })

    test('remote start command carries operation, temperature and cook time', () => {
        const { thinq, dev } = setup()
        dev.setProperty('remote_temperature', '350')
        dev.setProperty('remote_cook_time', '20')
        dev.setProperty('start', 'PRESS')
        assert.equal(hex(thinq.outbox[thinq.outbox.length - 1]), START_BAKE_350_20)

        dev.setProperty('remote_cook_time', '0')
        dev.setProperty('start', 'PRESS')
        assert.equal(hex(thinq.outbox[thinq.outbox.length - 1]), START_BAKE_350_NO_TIME)
    })

    test('cancel command', () => {
        const { thinq, dev } = setup()
        dev.setProperty('cancel', 'PRESS')
        assert.equal(hex(thinq.outbox[0]), CANCEL)
    })

    test('non-numeric staged values are ignored', () => {
        const { props, dev } = setup()
        dev.setProperty('remote_temperature', 'hot')
        assert.equal(props().remote_temperature, 350)
    })

    for (const [prop, value, command] of SETTINGS) {
        test(`${prop} = ${value} sends the preference frame`, () => {
            const { thinq, dev } = setup()
            dev.setProperty(prop, value)
            assert.equal(hex(thinq.outbox[0]), command)
        })
    }

    test('clock commands', () => {
        const { thinq, dev } = setup()
        dev.sendClock(19, 16, true)
        dev.sendClock(19, 17, false)
        assert.deepEqual(thinq.outbox.map(hex), [CLOCK_12H_7_16_PM, CLOCK_24H_19_17])
    })

    test('an unknown value is not sent', () => {
        const { thinq, dev } = setup()
        dev.setProperty('beeper_volume', 'Loud')
        assert.equal(thinq.outbox.length, 0)
    })
})
