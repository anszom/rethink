import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/RAC_056905_WW'
import type { Metadata } from '@/cloud/thinq'
import * as TLV from '@/util/tlv'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'RAC_056905_WW', modelName: 'TEST', swVersion: '1.0' }

// Live captures from a US-Q19MWZE indoor unit (firmware 0x885631, EEPROM checksum 0x5449), switched off.
// Cooling-only: 0x2c1 = 0x7 (cool, dry, fan). 0x2cd = 0x80000d: Jet cool and JET_INDI (Viraat).
// 0x2ca = 0x4000: AI_PLUS_CONVERTIBLE only. 0x34f = 0x400: ACTIVE_ENERGY_CONTROL.
const CAPS_RESPONSE_HEX =
    '0000040000008702010C79B001E180B047B0A0017CD40AD3E004006480B85020B8903CB8D020B9103CBAD020BB103CB0C1B103B304' +
    'B2A04000B2C0BC1022B37080000DABC0B480B4E01011B5A08000B542B6A05449B6F0885631B701B740BC40BD00EA10C0BD600C0FDD' +
    '04FA016C81B5C0B61034B648B5C1B61030B648B5C2B61030B64805BC'
const QUERY_RESPONSE_HEX =
    '0000040000008702041BAB7E407DC07E887F50347F90347EC07F00C85064C8817BD0147C00C8C0834083807C8083C0A880868086C0' +
    '870087C08F808940E880594088408A10188A50768A80ACE0021A59C05A005A7001050A5F406D4168816901D440F2700A50008200D5' +
    '40D580D5D03CD61020C900CAD05ACB10AFCB40CB9012CBC0CC105ECC4DCC909F8B40E800BF6003FFBFC0BFA003E6C000BE40BE801B' +
    '00BEC0C340C0C0C380CCC8CD08CD4890004B414BC14CC16002'
// Filter data: used 0 h, lifetime 720 h, reset date 0
const FILTER_NEVER_RESET_HEX = '02FF0400000087FD03010D0200000000D0020000000000003920'

// Writes, each one accepted by the unit
const WRITE_VIRAAT_ON_HEX = '0101040000006502010102C8C4A40A' // 0x323=4: 18 °C, fan 6, vertical swing on
const WRITE_VIRAAT_OFF_HEX = '0101040000006502010102C8C0E48E' // 0x323=0
const WRITE_AIPLUS_ON_HEX = '01010400000065020101028F812830' // 0x23e=1: 24 °C, both swings and the energy limit off

/** A device notification carrying the given TLVs (the CRC is not checked by the device class). */
function notify(...tlv: [number, number][]) {
    const body = Buffer.from(TLV.build(tlv.map(([t, v]) => ({ t, v }))))
    return Buffer.concat([Buffer.from([0, 0, 4, 0, 0, 0, 0x87, 2, 4, 0, body.length]), body, Buffer.from([0, 0])])
}

function buildReadyDevice(t: import('node:test').TestContext) {
    enableMockTimers(t)
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id: string, prop: string, value: string) => dev.setProperty(prop, value))

    thinq.emit('data', buf(CAPS_RESPONSE_HEX))
    thinq.emit('data', buf(QUERY_RESPONSE_HEX))
    // filter probe timeout, then initMakeSetConfig queries the values again
    tickMockTimers(t, 6000)
    thinq.emit('data', buf(QUERY_RESPONSE_HEX))

    thinq.resetRecorder()
    const get = (comp: string) => ha.getProperty(DEVICE_ID, comp, 'state')
    const set = (comp: string, value: string) => ha.setProperty(DEVICE_ID, comp, 'command', value)
    return { ha, thinq, dev, get, set, components: ha.devices[DEVICE_ID]!.config!.components as Record<string, any> }
}

const sent = (thinq: MockThinq2Device) => thinq.outbox.map((b) => hex(b))
/** The TLVs of each packet sent to the unit. */
const sentTLVs = (thinq: MockThinq2Device) =>
    thinq.outbox.map((b) => TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v]))

describe('RAC_056905_WW US-Q19MWZE (fw 0x885631)', () => {
    test('Jet and Viraat are one select, AI Plus is a choice of the energy limit', (t) => {
        const { components, dev } = buildReadyDevice(t)

        assert.equal(components.jet.platform, 'select')
        assert.deepEqual(components.jet.options, ['off', 'jet', 'viraat'])
        assert.equal(components.energylimit.platform, 'select')
        assert.equal(components.energylimit.name, 'AI Plus convertible')
        assert.deepEqual(components.energylimit.options, ['off', 'ai plus', '80%', '60%', '40%'])
        assert.equal(components.aiair, undefined)

        dev.drop()
    })

    test('Viraat and Jet are written only while cooling', (t) => {
        const { thinq, dev, set } = buildReadyDevice(t)

        set('jet', 'viraat') // off
        assert.deepEqual(sent(thinq), [])
        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 1])) // dry
        set('jet', 'viraat')
        assert.deepEqual(sent(thinq), [])

        thinq.emit('data', notify([0x1f9, 0]))
        thinq.resetRecorder()
        set('jet', 'viraat')
        assert.deepEqual(sent(thinq), [WRITE_VIRAAT_ON_HEX])
        set('jet', 'off')
        assert.deepEqual(sent(thinq), [WRITE_VIRAAT_ON_HEX, WRITE_VIRAAT_OFF_HEX])

        thinq.resetRecorder()
        set('jet', 'jet')
        assert.deepEqual(sentTLVs(thinq), [[[0x323, 1]]])

        dev.drop()
    })

    test('0x323 reads as off, jet or viraat', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t)

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0], [0x323, 4]))
        assert.equal(get('jet'), 'viraat')
        thinq.emit('data', notify([0x323, 1]))
        assert.equal(get('jet'), 'jet')
        thinq.emit('data', notify([0x323, 0]))
        assert.equal(get('jet'), 'off')

        dev.drop()
    })

    test('Jet is re-sent at power-up, Viraat is not', (t) => {
        const { thinq, dev } = buildReadyDevice(t)
        const jetWrites = () => sentTLVs(thinq).filter((tlvs) => tlvs.some(([t]) => t === 0x323))

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0], [0x323, 1]))
        thinq.emit('data', notify([0x1f7, 0]))
        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f7, 1]))
        assert.deepEqual(jetWrites(), [[[0x323, 1]]])

        thinq.emit('data', notify([0x323, 4]))
        thinq.emit('data', notify([0x1f7, 0]))
        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f7, 1]))
        assert.deepEqual(jetWrites(), [])

        dev.drop()
    })

    test('AI Plus and the limits each write their own tag, while cooling', (t) => {
        const { thinq, dev, set } = buildReadyDevice(t)

        set('energylimit', 'ai plus') // off
        assert.deepEqual(sent(thinq), [])

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0]))
        thinq.resetRecorder()
        set('energylimit', 'ai plus')
        assert.deepEqual(sent(thinq), [WRITE_AIPLUS_ON_HEX])

        // as the ThinQ app: a limit from AI Plus writes only the limit, off writes only AI Plus
        thinq.emit('data', notify([0x23e, 1]))
        thinq.resetRecorder()
        set('energylimit', '80%')
        assert.deepEqual(sentTLVs(thinq), [[[0x20d, 80]]])
        thinq.emit('data', notify([0x23e, 1], [0x20d, 0]))
        thinq.resetRecorder()
        set('energylimit', 'off')
        assert.deepEqual(sentTLVs(thinq), [[[0x23e, 0]]])

        thinq.emit('data', notify([0x23e, 0], [0x20d, 80]))
        thinq.resetRecorder()
        set('energylimit', 'off')
        assert.deepEqual(sentTLVs(thinq), [[[0x20d, 0]]])

        dev.drop()
    })

    test('AI Plus reads over the limit, in any order of the tags', (t) => {
        const { thinq, dev, get } = buildReadyDevice(t)

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0], [0x20d, 80]))
        assert.equal(get('energylimit'), '80%')
        thinq.emit('data', notify([0x20d, 0], [0x23e, 1]))
        assert.equal(get('energylimit'), 'ai plus')
        thinq.emit('data', notify([0x23e, 0], [0x20d, 60]))
        assert.equal(get('energylimit'), '60%')
        thinq.emit('data', notify([0x20d, 60], [0x23e, 0]))
        assert.equal(get('energylimit'), '60%')

        dev.drop()
    })

    test('AI Plus is not re-sent at power-up', (t) => {
        const { thinq, dev } = buildReadyDevice(t)

        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0], [0x23e, 1]))
        thinq.emit('data', notify([0x1f7, 0]))
        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f7, 1]))
        assert.ok(!sentTLVs(thinq).some((tlvs) => tlvs.some(([t]) => t === 0x23e || t === 0x20d)))

        dev.drop()
    })

    test('the last filter reset is unknown on a unit that never had one', (t) => {
        enableMockTimers(t)
        const ha = new MockHAConnection()
        const thinq = new MockThinq2Device(DEVICE_ID, META)
        const dev = new DUT(ha.asConnection(), thinq, META)

        thinq.emit('data', buf(CAPS_RESPONSE_HEX))
        thinq.emit('data', buf(QUERY_RESPONSE_HEX))
        tickMockTimers(t, 1000) // the filter probe goes out
        thinq.emit('data', buf(FILTER_NEVER_RESET_HEX))

        assert.equal(ha.getProperty(DEVICE_ID, 'filterlife', 'state'), 720)
        assert.equal(ha.getProperty(DEVICE_ID, 'changeddate', 'state'), 'None')

        dev.drop()
    })
})
