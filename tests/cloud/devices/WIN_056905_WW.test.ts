import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/WIN_056905_WW'
import type { Metadata } from '@/cloud/thinq'
import * as TLV from '@/util/tlv'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'WIN_056905_WW', modelName: 'TEST', swVersion: '1.0' }

const CAPS_REQUEST_HEX = '01010400000065020201027D416A0D'
const QUERY_REQUEST_HEX = '01010400000065020201027D425A6E'

// LW1022FVSM (#89), EEPROM checksum 0x3e5. 0x2c1 = 0x107: cool, dry, fan, energy saving.
// 0x2c2 = 0x54: fan 2, 4, 6. 0x2cd = 0. Values: on, fan only, fan 2, 22.5 °C room, 17.5 °C setpoint, no 0x322.
const LW1022_CAPS_RESPONSE_HEX =
    '000004000000A702016A51' +
    'B009B0600107B09054B0C1B103B300B340B4E05016B55060B6A003E5B6F0352200B85020B8903C' +
    'B8D020B9103CBC600201BD30080000BD47B5C0B61020B642B5C1B600B642B5C2B600B642B5C8B600B6427811'
const LW1022_QUERY_RESPONSE_HEX =
    '000004000000A702041643' +
    '7E427DC17E827F502D7F90238180C8C08340868086C08700884089408A008A50628A808C808CC0' +
    'ACD032D550F9D590FACAD086CB1086CB8CCBC0CC00CC90851B00C0C03967'

// Indian window AC (#284), EEPROM checksum 0x346. Same 0x2c1/0x2c2 as above, 0x2e1/0x2e2 = 32/60.
// Values: off in energy saver (0x1f9 = 8), fan 6, 28 °C room, 25 °C setpoint, no 0x322.
const U346_CAPS_RESPONSE_HEX =
    '000004000000A70201194AB009B0600107B09054B0C1B101B340B4C7B541B543B6A00346B6F0179800B85020B8903C' +
    'B8D020B9103CBC41BD47B5C0B61032B646B5C1B61030B646B5C2B61030B646B5C8B61032B646607B'
const U346_QUERY_RESPONSE_HEX =
    '000004000000A70204F33F7E487DC07E867F50387F90328180868086C08700884089428A028A506F8A808C808CC0ACD032D550AED5' +
    '90FACAD092CB109CCB8CCBC0CC00CC909B1B00C0C02A2F'

const WRITE_POWER_OFF_HEX = '01010400000065020101027DC00576' // 0x1f7=0

/** A device notification carrying the given TLVs (the CRC is not checked by the device class). */
function notify(...tlv: [number, number][]) {
    const body = Buffer.from(TLV.build(tlv.map(([t, v]) => ({ t, v }))))
    return Buffer.concat([Buffer.from([0, 0, 4, 0, 0, 0, 0xa7, 2, 4, 0, body.length]), body, Buffer.from([0, 0])])
}

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id: string, prop: string, value: string) => dev.setProperty(prop, value))
    return { ha, thinq, dev }
}

function buildReadyDevice(t: import('node:test').TestContext, capsHex: string, queryHex: string) {
    enableMockTimers(t)
    const { ha, thinq, dev } = makeDevice()
    thinq.emit('data', buf(capsHex))
    thinq.emit('data', buf(queryHex))
    tickMockTimers(t, 6000)
    // the answer to the query sent with the config
    thinq.emit('data', buf(queryHex))
    thinq.resetRecorder()
    const climate = (ha.devices[DEVICE_ID]!.config!.components as Record<string, any>).climate
    return { ha, thinq, dev, climate }
}

const sent = (thinq: MockThinq2Device) => thinq.outbox.map((b) => hex(b))
/** The TLVs of every frame sent to the unit, one array per frame. */
const sentTLV = (thinq: MockThinq2Device) =>
    thinq.outbox.map((b) => TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v]))

describe('WIN_056905_WW', () => {
    test('queries the caps, then the values once the 0xa7 caps reply arrives', (t) => {
        enableMockTimers(t)
        const { thinq, dev } = makeDevice()
        assert.deepEqual(sent(thinq), [CAPS_REQUEST_HEX])

        thinq.resetRecorder()
        thinq.emit('data', buf(LW1022_CAPS_RESPONSE_HEX))
        assert.equal(dev.query_caps_timeout, undefined)
        assert.deepEqual(sent(thinq), [QUERY_REQUEST_HEX])

        dev.drop()
    })

    test('modes, fan speeds and setpoint range from the caps, no swing', (t) => {
        const { ha, climate, dev } = buildReadyDevice(t, U346_CAPS_RESPONSE_HEX, U346_QUERY_RESPONSE_HEX)

        assert.equal((ha.devices[DEVICE_ID]!.config as Record<string, any>).device.name, 'LG Air Conditioner')
        assert.deepEqual(climate.modes, ['off', 'cool', 'dry', 'fan_only'])
        assert.deepEqual(climate.preset_modes, ['eco'])
        assert.deepEqual(climate.fan_modes, ['low', 'medium', 'high'])
        assert.equal(climate.min_temp, 16)
        assert.equal(climate.max_temp, 30)
        // 0x2cd = 0
        assert.equal(climate.swing_modes, undefined)
        assert.equal(climate.swing_mode_command_topic, undefined)

        dev.drop()
    })

    for (const [unit, capsHex, queryHex, max] of [
        ['SLEEP_TIMER (0x2d3 = 0x7)', U346_CAPS_RESPONSE_HEX, U346_QUERY_RESPONSE_HEX, 7],
        ['SLEEP_TIMER_12H alone (0x2d3 = 0x5016)', LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX, 12],
    ] as const) {
        test(`sleep timer up to ${max} h from ${unit}`, (t) => {
            const { ha, dev } = buildReadyDevice(t, capsHex, queryHex)
            const components = ha.devices[DEVICE_ID]!.config!.components as Record<string, any>
            assert.equal(components.sleeptimer?.max, max)
            dev.drop()
        })
    }

    test('sleep timer write, in minutes', (t) => {
        // the LW1022FVSM capture is running
        const { ha, thinq, dev } = buildReadyDevice(t, LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX)

        ha.setProperty(DEVICE_ID, 'sleeptimer', 'command', '1.5')
        assert.deepEqual(sentTLV(thinq), [[[0x21a, 90]]])

        dev.drop()
    })

    test('publishes the values of a running unit', (t) => {
        const { ha, dev } = buildReadyDevice(t, LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX)
        const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)

        assert.equal(get('mode_state'), 'fan_only')
        assert.equal(get('preset_mode_state'), 'none')
        assert.equal(get('fan_mode_state'), 'low')
        assert.equal(get('current_temperature'), 22.5)
        assert.equal(get('temperature_state'), 17.5)

        dev.drop()
    })

    test('energy saver reads as cool with preset eco, dry as dry', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, U346_CAPS_RESPONSE_HEX, U346_QUERY_RESPONSE_HEX)
        const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)

        assert.equal(get('mode_state'), 'off')
        assert.equal(get('fan_mode_state'), 'high')
        assert.equal(get('current_temperature'), 28)
        assert.equal(get('temperature_state'), 25)

        thinq.emit('data', notify([0x1f7, 1]))
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('preset_mode_state'), 'eco')

        thinq.emit('data', notify([0x1f9, 1]))
        assert.equal(get('mode_state'), 'dry')
        assert.equal(get('preset_mode_state'), 'none')

        thinq.emit('data', notify([0x1f9, 0]))
        assert.equal(get('mode_state'), 'cool')
        assert.equal(get('preset_mode_state'), 'none')

        dev.drop()
    })

    test('climate writes', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX)
        const write = (topic: string, value: string) => {
            thinq.resetRecorder()
            ha.setProperty(DEVICE_ID, 'climate', topic + '_command', value)
            return thinq.outbox
        }

        write('mode', 'off')
        assert.deepEqual(sent(thinq), [WRITE_POWER_OFF_HEX])

        // one frame: the mode, power on, the cached fan and setpoint
        write('mode', 'cool')
        assert.deepEqual(sentTLV(thinq), [
            [
                [0x1f9, 0],
                [0x1f7, 1],
                [0x1fa, 2],
                [0x1fe, 35],
            ],
        ])

        // dry is 1 (8 is energy saver)
        write('mode', 'dry')
        assert.deepEqual(sentTLV(thinq)[0]![0], [0x1f9, 1])

        write('preset_mode', 'eco')
        assert.deepEqual(sentTLV(thinq)[0]![0], [0x1f9, 8])

        write('fan_mode', 'medium')
        assert.deepEqual(sentTLV(thinq), [
            [
                [0x1fa, 4],
                [0x1f9, 8],
                [0x1fe, 35],
            ],
        ])

        write('temperature', '21.5')
        assert.deepEqual(sentTLV(thinq), [
            [
                [0x1fe, 43],
                [0x1f9, 8],
                [0x1fa, 4],
            ],
        ])

        dev.drop()
    })
})
