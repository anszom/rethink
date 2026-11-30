import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/POT_056905_WW'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'POT_056905_WW', modelName: 'LP1419IVSM', swVersion: '115100' }

// Real packet captures from an LG LP1419IVSM, 2026-11-30.

// 0x2d5=3: MOMENTARY_INOUTDOOR (power meter)
const LP1419_CAPS_RESPONSE_HEX =
    '000004000000A70201F845' +
    'B01011B047B09054B0C1B103B35010B4C7B541B543B6A0045BB6F0115100BD01B85020B8903CB8D0' +
    '20B9103CBC41BD47B5C0B61020B646B5C1B61032B646B5C2B61032B64646AC'

// While cooling: 0x232=317 (Wh used since switched on), 0x355=217 and 0x356=250 (filter remaining time and life, h)
const LP1419_QUERY_RESPONSE_HEX =
    '000004000000A70204FB48' +
    '7E407DC17E867F502F7F9020C84086903986C08700884089408A10178A50538A8F8CA0013D8CD043' +
    'ACE001F2D550D9D590FACAD066CB10B8CB8CCBCFCC106FCC90871B01C0C0AC40A121'

// Ten minutes later: 0x232=411
const LP1419_QUERY_RESPONSE_LATER_HEX =
    '000004000000A70204C948' +
    '7E407DC17E867F50317F9020C840868086D0388700884089408A102E8A50518A8F8CA0019B8CD025' +
    'ACE00402D550D8D590FACAD056CB10A4CB8CCBCFCC1054CC908A1B01C0C0AC40F612'

// While off: 0x1f7=0, 0x232=0, 0x355=216
const LP1419_QUERY_RESPONSE_OFF_HEX =
    '000004000000A702043D43' +
    '7E407DC07E827F502F7F9032C85064868086C08700884089408A028A50568A808C808CC0ACD032D5' +
    '50D8D590FACAD085CB1094CB8CCBC0CC1089CC90871B00C0C0AC403AA6'

function buildReadyDevice(t: import('node:test').TestContext, capsHex: string, queryHex: string) {
    enableMockTimers(t)
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id: string, prop: string, value: string) => dev.setProperty(prop, value))

    thinq.emit('data', buf(capsHex))
    thinq.emit('data', buf(queryHex))
    // setMaskingInfo delay, then makeConfig queries the values again
    tickMockTimers(t, 1000)
    thinq.emit('data', buf(queryHex))

    thinq.resetRecorder()
    return { ha, thinq, dev }
}

describe('POT_056905_WW LP1419IVSM (fw 115100)', () => {
    test('energy used since the unit was switched on', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, LP1419_CAPS_RESPONSE_HEX, LP1419_QUERY_RESPONSE_HEX)
        assert.equal(ha.getProperty(DEVICE_ID, 'energy_total', 'state'), 317)

        thinq.emit('data', buf(LP1419_QUERY_RESPONSE_LATER_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'energy_total', 'state'), 411)

        thinq.emit('data', buf(LP1419_QUERY_RESPONSE_OFF_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'energy_total', 'state'), 0)

        dev.drop()
    })

    test('filter remaining time, counting down while the unit runs, and filter life', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t, LP1419_CAPS_RESPONSE_HEX, LP1419_QUERY_RESPONSE_HEX)
        assert.equal(ha.getProperty(DEVICE_ID, 'filterremaining', 'state'), 217)
        assert.equal(ha.getProperty(DEVICE_ID, 'filterlife', 'state'), 250)

        thinq.emit('data', buf(LP1419_QUERY_RESPONSE_OFF_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'filterremaining', 'state'), 216)

        dev.drop()
    })
})
