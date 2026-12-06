import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EBIR__4'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EBIR__4'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '' }

// Real frames captured from an LG LF21G6200S /00 (2REF11EBIR__4) through the rethink bridge.
const FRAME_INITIAL_10EB = buf(
    'AA4710EB0204070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF02990101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780BBB',
)
const FRAME_ENVELOPE_CAPS = buf(
    'AAFF100A005A008F4800010A8500480007083130312D3030303101083130312D3030303201083130312D3030303300083130312D3030303400083130312D3030303500083130312D3030303601083130312D3030303700316ABB',
)

const FRAME_FRIDGE_41 = buf(
    'AA8810EC0204070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780203070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007846BB',
)
const FRAME_FREEZER_0 = buf(
    'AA8810EC0204070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780204060102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007846BB',
)
const FRAME_DOOR_OPEN = buf(
    'AA8810EC0204070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780204070102020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007840BB',
)
const FRAME_ICE_PLUS_ON = buf(
    'AA8810EC0204070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780204070202020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007840BB',
)
const FRAME_ICE_MAKER_OFF = buf(
    'AA8810EC0204070102020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0103FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780204070102020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0103FF0200FF00FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00784CBB',
)
const FRAME_ICE_MAKER_MAKING = buf(
    'AA8810EC0204070202020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0103FF0200FF00FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780204070202020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0105FF0200FF01FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00784FBB',
)
const FRAME_SABBATH_ON = buf(
    'AA8810EC0204070202020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0103FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780204070102020601000001FFFFFF01FFFF01FFFFFFFFFFFFFF029A0103FF0200FF00FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00784FBB',
)
const FRAME_UNIT_C = buf(
    'AA8810EC0204070102020601000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0105FF0200FF01FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780205070102020601010001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0105FF0200FF01FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00784CBB',
)
const FRAME_USAGE = buf(
    'AA3810C50A0801000200002302000000000003000100000A11000C0001CA120000000000130004000038210000000000220000000000DEBB',
)

const APP_FRIDGE_41 =
    'AA7EF017FF03FFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFB8BB'
const APP_FREEZER_0 =
    'AA7EF017FFFF06FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFA5BB'
const APP_ICE_PLUS_ON =
    'AA7EF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBEBB'
const APP_ICE_PLUS_OFF =
    'AA7EF017FFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFBB'
const APP_SMART_GRID_OFF =
    'AA7EF017FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBCBB'
const APP_SABBATH_ON =
    'AA7EF017FFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFBB'
const APP_SMART_LEARNER_OFF =
    'AA7EF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBCBB'
const APP_BUTTON_SOUND_OFF =
    'AA7EF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFF0000FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBCBB'
const APP_NOTIFICATION_MELODY2 =
    'AA7EF017FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF0002FFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBEBB'

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function props(ha: MockHAConnection) {
    return ha.devices[DEVICE_ID].properties
}

function lastSent(thinq: MockThinq2Device) {
    return thinq.outbox[thinq.outbox.length - 1].toString('hex').toUpperCase()
}

describe(MODEL_ID, () => {
    test('start sends initial status query', () => {
        const { thinq, dev } = makeDevice()
        dev.start()
        assert.equal(lastSent(thinq), 'AA0EF0ED1211010000010400EBBB')
    })

    test('config waits for temperature unit, sets ranges and enum options, and omits unequipped entities', () => {
        const { ha, thinq } = makeDevice()
        assert.equal(ha.devices[DEVICE_ID]?.config, undefined)
        thinq.emit('data', FRAME_INITIAL_10EB)
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°F')
        assert.equal(components.fridge_setpoint.min, 33)
        assert.equal(components.fridge_setpoint.max, 43)
        assert.equal(components.freezer_setpoint.min, -7)
        assert.equal(components.freezer_setpoint.max, 5)
        assert.equal(components.ice_maker.device_class, 'enum')
        assert.deepEqual(components.ice_maker.options, ['Off', 'Ice Making', 'Full'])
        assert.equal(components.flex_setpoint, undefined)
        assert.equal(components.water_dispensed, undefined)
        assert.equal(components.fresh_air_filter, undefined)
    })

    test('decodes initial 10EB status block', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_INITIAL_10EB)
        assert.deepEqual(props(ha), {
            fridge_setpoint: 40,
            freezer_setpoint: -1,
            door: 'OFF',
            ice_plus: 'OFF',
            ice_maker: 'Full',
            sabbath_mode: 'OFF',
            smart_learner: 'ON',
            smart_grid: 'Seasonal Energy Saver',
            water_filter: 0,
            button_sound: 'ON',
            notification_sound: 'Melody 1',
        })
    })

    test('decodes 10EC deltas and Celsius unit switch', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_FRIDGE_41)
        assert.equal(props(ha).fridge_setpoint, 41)

        thinq.emit('data', FRAME_FREEZER_0)
        assert.equal(props(ha).freezer_setpoint, 0)

        thinq.emit('data', FRAME_DOOR_OPEN)
        assert.equal(props(ha).door, 'ON')

        thinq.emit('data', FRAME_ICE_PLUS_ON)
        assert.equal(props(ha).ice_plus, 'ON')

        thinq.emit('data', FRAME_ICE_MAKER_OFF)
        assert.equal(props(ha).ice_maker, 'Off')

        thinq.emit('data', FRAME_ICE_MAKER_MAKING)
        assert.equal(props(ha).ice_maker, 'Ice Making')

        thinq.emit('data', FRAME_SABBATH_ON)
        assert.equal(props(ha).sabbath_mode, 'ON')

        thinq.emit('data', FRAME_UNIT_C)
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(components.fridge_setpoint.min, 1)
        assert.equal(components.fridge_setpoint.max, 7)
        assert.equal(props(ha).fridge_setpoint, 4)
        assert.equal(props(ha).freezer_setpoint, -18)
    })

    test('decodes 10C5 door usage report', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_INITIAL_10EB)
        thinq.emit('data', FRAME_USAGE)
        assert.equal(props(ha).door_openings, 0x23)
        assert.equal(props(ha).door_open_time, 0x01ca)
    })

    test('decodes 103E cumulative energy statistics and newly confirmed 10EC states', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_INITIAL_10EB)

        // Captured 103E packets from Multi Hour Logs & Post Check Action Logs
        thinq.emit('data', 'AA0B103E000800D10EBFBB')
        assert.equal(props(ha).energy, 209)
        thinq.emit('data', 'AA0B103E000D0155182BBB')
        assert.equal(props(ha).energy, 341)

        // Captured water_filter reset (100%) and Smart Grid Peak Energy Saver (3)
        thinq.emit(
            'data',
            'AA8810EC0205070102020600000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6400FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780205070102020000000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6464FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007821BB',
        )
        assert.equal(props(ha).water_filter, 100)

        thinq.emit(
            'data',
            'AA8810EC0205070102020000000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6464FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00780205070102030000000001FFFFFF00FFFF01FFFFFFFFFFFFFF029A0101FF0200FF02FF6464FFFFFF01FF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF007886BB',
        )
        assert.equal(props(ha).smart_grid, 'Peak Energy Saver')
    })

    test('acks 0x0A long-frame envelopes automatically', () => {
        const { thinq } = makeDevice()
        const sent: unknown[] = []
        thinq.on('sendRawPacket', (body) => sent.push(body))
        thinq.emit('data', FRAME_ENVELOPE_CAPS)
        assert.deepEqual(sent, [{ cmd: 'ack', type: 1, data: 'AA0AF0000A048F48DCBB' }])
    })

    test('setProperty reproduces captured F017 commands byte-for-byte', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', FRAME_INITIAL_10EB)

        dev.setProperty('fridge_setpoint', '41')
        assert.equal(lastSent(thinq), APP_FRIDGE_41)

        dev.setProperty('freezer_setpoint', '0')
        assert.equal(lastSent(thinq), APP_FREEZER_0)

        dev.setProperty('ice_plus', 'ON')
        assert.equal(lastSent(thinq), APP_ICE_PLUS_ON)

        dev.setProperty('ice_plus', 'OFF')
        assert.equal(lastSent(thinq), APP_ICE_PLUS_OFF)

        dev.setProperty('smart_grid', 'Not In Use')
        assert.equal(lastSent(thinq), APP_SMART_GRID_OFF)

        dev.setProperty('sabbath_mode', 'ON')
        assert.equal(lastSent(thinq), APP_SABBATH_ON)

        dev.setProperty('smart_learner', 'OFF')
        assert.equal(lastSent(thinq), APP_SMART_LEARNER_OFF)

        dev.setProperty('button_sound', 'OFF')
        assert.equal(lastSent(thinq), APP_BUTTON_SOUND_OFF)

        dev.setProperty('notification_sound', 'Melody 2')
        assert.equal(lastSent(thinq), APP_NOTIFICATION_MELODY2)
    })

    test('Celsius setProperty uses non-linear lookup tables and ignores invalid values', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', FRAME_UNIT_C)
        const sentBefore = thinq.outbox.length

        dev.setProperty('fridge_setpoint', '4')
        assert.equal(thinq.outbox.length, sentBefore + 1)
        const fridgePayload = thinq.outbox[thinq.outbox.length - 1].subarray(2, 2 + 120)
        assert.equal(fridgePayload[2 + 1], 5)
        assert.equal(fridgePayload[2 + 8], 1)

        dev.setProperty('freezer_setpoint', '-18')
        const freezerPayload = thinq.outbox[thinq.outbox.length - 1].subarray(2, 2 + 120)
        assert.equal(freezerPayload[2 + 2], 7)
        assert.equal(freezerPayload[2 + 8], 1)

        const countBeforeInvalid = thinq.outbox.length
        dev.setProperty('fridge_setpoint', '32')
        dev.setProperty('freezer_setpoint', '-99')
        dev.setProperty('smart_grid', 'Invalid')
        dev.setProperty('notification_sound', 'Invalid')
        assert.equal(thinq.outbox.length, countBeforeInvalid)
    })
})
