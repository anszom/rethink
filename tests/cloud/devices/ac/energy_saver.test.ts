import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import ACDevice from '@/cloud/devices/ac/ac_device'
import type { Connection } from '@/cloud/homeassistant'
import type { Device as Thinq2Device } from '@/cloud/thinq2/device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'
import * as TLV from '@/util/tlv'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'TEST_AC', modelName: 'TEST', swVersion: '1.0' }

class TestAC extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { tempStep: 0.5 })
    }
}

// Window AC (#284), EEPROM checksum 0x346. 0x2c1 = 0x107: cool, dry, fan, energy saving.
const CAPS_RESPONSE_HEX =
    '000004000000A70201194AB009B0600107B09054B0C1B101B340B4C7B541B543B6A00346B6F0179800B85020B8903C' +
    'B8D020B9103CBC41BD47B5C0B61032B646B5C1B61030B646B5C2B61030B646B5C8B61032B646607B'
// Off in energy saver (0x1f9 = 8), fan 6, 28 °C room, 25 °C setpoint.
const QUERY_RESPONSE_HEX =
    '000004000000A70204F33F7E487DC07E867F50387F90328180868086C08700884089428A028A506F8A808C808CC0ACD032D550AED5' +
    '90FACAD092CB109CCB8CCBC0CC00CC909B1B00C0C02A2F'

function frame(tlv: TLV.TLV[]) {
    const body = Buffer.from(TLV.build(tlv))
    return Buffer.concat([Buffer.from([0, 0, 4, 0, 0, 0, 0xa7, 2, 4, 0, body.length]), body, Buffer.from([0, 0])])
}

/** A device notification carrying the given TLVs (the CRC is not checked by the device class). */
const notify = (...tlv: [number, number][]) => frame(tlv.map(([t, v]) => ({ t, v })))

/** The captured frame with some tags given other values. */
function withTags(frameHex: string, values: Record<number, number>) {
    const f = buf(frameHex)
    return frame(TLV.parse(f.subarray(11, f.length - 2)).map(({ t, v }) => ({ t, v: values[t] ?? v })))
}

function buildReadyDevice(t: import('node:test').TestContext, caps = buf(CAPS_RESPONSE_HEX)) {
    enableMockTimers(t)
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new TestAC(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id: string, prop: string, value: string) => dev.setProperty(prop, value))
    thinq.emit('data', caps)
    thinq.emit('data', buf(QUERY_RESPONSE_HEX))
    tickMockTimers(t, 6000)
    // the answer to the query sent with the config
    thinq.emit('data', buf(QUERY_RESPONSE_HEX))
    thinq.resetRecorder()
    const climate = (ha.devices[DEVICE_ID]!.config!.components as Record<string, any>).climate
    const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)
    const write = (topic: string, value: string) => {
        thinq.resetRecorder()
        ha.setProperty(DEVICE_ID, 'climate', topic + '_command', value)
        return thinq.outbox.map((b) => TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v]))
    }
    return { thinq, dev, climate, get, write }
}

describe('ACDevice energy saver', () => {
    test('is preset eco of the climate entity, not a mode', (t) => {
        const { climate, dev } = buildReadyDevice(t)

        assert.deepEqual(climate.modes, ['off', 'cool', 'dry', 'fan_only'])
        assert.deepEqual(climate.preset_modes, ['eco'])
        assert.equal(climate.preset_mode_state_topic, '$this/climate-preset_mode')
        assert.equal(climate.preset_mode_command_topic, '$this/climate-preset_mode/set')

        dev.drop()
    })

    test('no preset without the caps bit', (t) => {
        const { climate, dev } = buildReadyDevice(t, withTags(CAPS_RESPONSE_HEX, { 0x2c1: 0x7 }))

        assert.equal(climate.preset_modes, undefined)
        assert.equal(climate.preset_mode_command_topic, undefined)

        dev.drop()
    })

    test('reads as cool with preset eco, and acts as cool', (t) => {
        const { thinq, get, dev } = buildReadyDevice(t)

        // the captured unit is off in energy saver
        assert.equal(get('mode_state'), 'off')
        assert.equal(get('preset_mode_state'), 'eco')

        thinq.emit('data', notify([0x1f7, 1]))
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('preset_mode_state'), 'eco')
        // 0x6c: the compressor is not running yet
        assert.equal(get('action'), 'idle')
        thinq.emit('data', notify([0x6c, 1]))
        assert.equal(get('action'), 'cooling')

        thinq.emit('data', notify([0x1f9, 1]))
        assert.equal(get('mode_state'), 'dry')
        assert.equal(get('preset_mode_state'), 'none')

        thinq.emit('data', notify([0x1f9, 8]))
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('preset_mode_state'), 'eco')

        dev.drop()
    })

    test('preset eco writes the mode and switches the unit on', (t) => {
        const { thinq, write, dev } = buildReadyDevice(t)

        thinq.emit('data', notify([0x1f7, 0], [0x1f9, 2]))
        assert.deepEqual(write('preset_mode', 'eco'), [
            [
                [0x1f9, 8],
                [0x1f7, 1],
                [0x1fa, 6],
                [0x1fe, 50],
            ],
        ])

        dev.drop()
    })

    test('preset none goes back to cool, and changes nothing outside energy saver', (t) => {
        const { thinq, write, dev } = buildReadyDevice(t)

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 8]))
        assert.deepEqual(write('preset_mode', 'none'), [
            [
                [0x1f9, 0],
                [0x1f7, 1],
                [0x1fa, 6],
                [0x1fe, 50],
            ],
        ])

        thinq.emit('data', notify([0x1f9, 2]))
        assert.deepEqual(write('preset_mode', 'none'), [])

        dev.drop()
    })

    test('mode cool leaves energy saver', (t) => {
        const { thinq, write, dev } = buildReadyDevice(t)

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 8]))
        assert.deepEqual(write('mode', 'cool')[0]![0], [0x1f9, 0])

        dev.drop()
    })
})
