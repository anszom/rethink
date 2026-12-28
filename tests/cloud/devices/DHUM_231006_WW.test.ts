import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/DHUM_231006_WW'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'
import { enableMockTimers } from '@/tests/helpers/timers'
import * as TLV from '@/util/tlv'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'DHUM_231006_WW'
const META: Metadata = { modelId: MODEL_ID, modelName: 'TEST DHUM', swVersion: '311' }

// Captured from a DHUM_231006_WW on 2026-07-27: its status, and its answer to the LG cloud setting the fan to high
const STATUS_HEX =
    '000004000000A7020470707DC17E50567E8894D02D7F503686C087008980C900D80187806150B4CD90308840CE80AB00A88187C1E801EE40618089408380EA406241F8008C901B8CD024B5D056B600B648B5D013B600B642B5D055B600B647B5D014B600B648B5D016B600B6485CF05614135D301500FFFA80CDC05DC3'
const FAN_HIGH_NOTIFY_HEX = '000004000000A702047D177E86B5D056B600B646B5D014B600B646B5D016B600B64648F8'

function makeReadyDevice(t: import('node:test').TestContext) {
    enableMockTimers(t)
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    // no capability reply was captured from this model, the driver only looks for its 0x2da
    dev.processTLV([{ t: 0x2da, v: 0 }])
    thinq.emit('data', buf(STATUS_HEX))
    thinq.resetRecorder()
    return { thinq, dev, properties: ha.devices[DEVICE_ID]!.properties }
}

function sentTlvs(thinq: MockThinq2Device) {
    return thinq.outbox.map((packet) => TLV.parse(packet.subarray(11, packet.length - 2)).map(({ t, v }) => ({ t, v })))
}

describe(MODEL_ID, () => {
    test('decodes the captured status', (t) => {
        const { dev, properties } = makeReadyDevice(t)

        assert.equal(dev.initialValuesReceived, true)
        assert.equal(properties['humidifier-power'], 'ON')
        assert.equal(properties['humidifier-mode'], 'Smart Plus')
        assert.equal(properties['fan_speed-'], 'auto')
        assert.equal(properties['humidifier-target_humidity'], 45)
        assert.equal(properties['humidifier-current_humidity'], 48)
        assert.equal(properties['ionizer-'], 'ON')
        assert.equal(properties['uv_nano-'], 'ON')
        assert.equal(properties['bucket_light-'], 'OFF')
        assert.equal(properties['bucket_full-'], 'OFF')
        assert.equal(properties['off_timer-'], 0)
        assert.equal(properties['swing-'], 'Multipurpose')
        assert.equal(properties['temperature-'], 27)
        assert.equal(properties['child_lock-'], 'OFF')
        assert.equal(properties['display-'], 'OFF')
        assert.equal(properties['bell-'], 'OFF')
        assert.equal(properties['light_color-'], 'White')
        assert.equal(properties['auto_dry-'], 'off')
        assert.equal(properties['melody-'], 'Default')
        assert.equal(properties['error-'], 0)
    })

    test('fan speed is written on its own, without the table of the DHUM_056905_WW', (t) => {
        const { thinq, dev, properties } = makeReadyDevice(t)

        dev.setProperty('fan_speed-', 'high')
        assert.deepEqual(sentTlvs(thinq), [[{ t: 0x1fa, v: 6 }]])

        thinq.emit('data', buf(FAN_HIGH_NOTIFY_HEX))
        assert.equal(properties['fan_speed-'], 'high')
    })

    test('a mode of two words is written with power on', (t) => {
        const { thinq, dev } = makeReadyDevice(t)

        dev.setProperty('humidifier-mode', 'Smart Plus')
        assert.deepEqual(sentTlvs(thinq), [
            [
                { t: 0x1f9, v: 86 },
                { t: 0x1f7, v: 1 },
            ],
        ])
    })

    test('air direction and child lock are written with power and mode', (t) => {
        const { thinq, dev } = makeReadyDevice(t)
        const powerAndMode = [
            { t: 0x1f7, v: 1 },
            { t: 0x1f9, v: 86 },
        ]

        dev.setProperty('swing-', 'Focused')
        dev.setProperty('child_lock-', 'ON')
        assert.deepEqual(sentTlvs(thinq), [
            [{ t: 0x189, v: 2 }, ...powerAndMode],
            [{ t: 0x3a9, v: 1 }, ...powerAndMode],
        ])
    })

    test('display and button sound are inverted', (t) => {
        const { thinq, dev } = makeReadyDevice(t)

        dev.setProperty('display-', 'ON')
        dev.setProperty('bell-', 'OFF')
        assert.deepEqual(sentTlvs(thinq), [[{ t: 0x21f, v: 0 }], [{ t: 0x3a0, v: 1 }]])
    })
})
