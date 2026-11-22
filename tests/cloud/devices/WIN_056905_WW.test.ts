import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/WIN_056905_WW'
import type { Metadata } from '@/cloud/thinq'
import * as TLV from '@/util/tlv'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'
import { assertSnapshot } from '@/tests/helpers/snapshot'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'WIN_056905_WW', modelName: 'TEST', swVersion: '1.0' }

// These tests pin the current behaviour of the handler, including what is known to be wrong for
// these units (heat and swing offered, no dry or medium fan, energy saver not shown).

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

// Writes as the handler sends them today (LW1022FVSM state)
const WRITE_POWER_OFF_HEX = '01010400000065020101027DC00576' // 0x1f7=0
const WRITE_POWER_ON_HEX = '01010400000065020101047DC17E4258C1' // 0x1f7=1 0x1f9=2
// 0x1f9=0 0x1f7=1 0x1fa=2 0x1fe=35 0x322: never reported by the unit, sent as a 4-byte 0
const WRITE_MODE_COOL_HEX = '010104000000650201010E7E407DC17E827F9023C8B000000015FC'
const WRITE_FAN_HIGH_HEX = '01010400000065020101077E867E427F9023987F' // 0x1fa=6 0x1f9=2 0x1fe=35
const WRITE_TEMP_21_HEX = '01010400000065020101077F902A7E427E825916' // 0x1fe=42 0x1f9=2 0x1fa=2
const WRITE_TEMP_30_HEX = '01010400000065020101077F903C7E427E8290C9' // 0x1fe=60 0x1f9=2 0x1fa=2
const WRITE_SWING_ON_HEX = '0101040000006502010107C890647E427E826CE6' // 0x322=100 0x1f9=2 0x1fa=2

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
    thinq.resetRecorder()
    return { ha, thinq, dev }
}

const sent = (thinq: MockThinq2Device) => thinq.outbox.map((b) => hex(b))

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

    test('publishes the values of a running unit', (t) => {
        const { ha, dev } = buildReadyDevice(t, LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX)
        const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)

        assert.equal(get('mode_state'), 'fan_only')
        assert.equal(get('fan_mode_state'), 'low')
        assert.equal(get('current_temperature'), 22.5)
        assert.equal(get('temperature_state'), 17.5)
        assert.equal(get('swing_mode_state'), undefined)

        dev.drop()
    })

    test('a unit switched off reads as off, energy saver has no HA mode', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, U346_CAPS_RESPONSE_HEX, U346_QUERY_RESPONSE_HEX)
        const get = (topic: string) => ha.getProperty(DEVICE_ID, 'climate', topic)

        assert.equal(get('mode_state'), 'off')
        assert.equal(get('fan_mode_state'), 'high')
        assert.equal(get('current_temperature'), 28)
        assert.equal(get('temperature_state'), 25)

        // switched on in energy saver: the mode state is not updated
        thinq.emit('data', notify([0x1f7, 1]))
        assert.equal(get('mode_state'), 'off')

        thinq.emit('data', notify([0x1f9, 1]))
        assert.equal(get('mode_state'), 'off', 'dry has no HA mode either')

        thinq.emit('data', notify([0x1f9, 0]))
        assert.equal(get('mode_state'), 'cool')

        dev.drop()
    })

    test('climate writes', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX)
        const write = (topic: string, value: string) => {
            thinq.resetRecorder()
            ha.setProperty(DEVICE_ID, 'climate', topic + '_command', value)
            return sent(thinq)
        }

        assert.deepEqual(write('mode', 'off'), [WRITE_POWER_OFF_HEX])
        // a separate power-on frame (with the cached mode), then the mode frame
        assert.deepEqual(write('mode', 'cool'), [WRITE_POWER_ON_HEX, WRITE_MODE_COOL_HEX])
        dev.raw_clip_state[0x1f9] = 2

        assert.deepEqual(write('fan_mode', 'high'), [WRITE_FAN_HIGH_HEX])
        dev.raw_clip_state[0x1fa] = 2

        assert.deepEqual(write('temperature', '21'), [WRITE_TEMP_21_HEX])
        assert.deepEqual(write('temperature', '40'), [WRITE_TEMP_30_HEX], 'clamped to 30 °C')
        assert.deepEqual(write('swing_mode', 'on'), [WRITE_SWING_ON_HEX])

        dev.drop()
    })

    // The whole published discovery config and the properties after the values reply. Any change
    // to these must be deliberate: refresh with UPDATE_SNAPSHOTS=1 and review the diff.
    test('HA snapshot, LW1022FVSM', async (t) => {
        const { ha, dev } = buildReadyDevice(t, LW1022_CAPS_RESPONSE_HEX, LW1022_QUERY_RESPONSE_HEX)
        await assertSnapshot(new URL('snapshots/WIN_056905_WW.LW1022FVSM.json', import.meta.url), ha.devices[DEVICE_ID])
        dev.drop()
    })

    test('HA snapshot, EEPROM 0x346', async (t) => {
        const { ha, dev } = buildReadyDevice(t, U346_CAPS_RESPONSE_HEX, U346_QUERY_RESPONSE_HEX)
        await assertSnapshot(new URL('snapshots/WIN_056905_WW.0x346.json', import.meta.url), ha.devices[DEVICE_ID])
        dev.drop()
    })
})
