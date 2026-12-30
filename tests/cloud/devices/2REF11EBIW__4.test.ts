import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REF11EBIW__4'
import AABBDevice from '@/cloud/devices/aabb_device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REF11EBIW__4'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '' }

// Real 10EC frames captured from the live unit (58d8a73e-5ee3-1dd4-8360-3034db7aa710)
// through the bridge. Status block (68 bytes, cur is the second block):
//   [1]=08 fridge raw (36°F = 44-8)   [2]=06 freezer raw (0°F = 6-6)
//   [3]=01 Ice Plus off   [7]=door   [8]=00 °F   [14]=00 Sabbath off
//   [35]/[36]=58 (88%) filters
// These two frames differ only in byte [7]: door opened, then closed.
const FRAME_DOOR_OPEN = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF02FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020001000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF02FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3EBB',
)
const FRAME_DOOR_CLOSED = buf(
    'AA8E10EC0208060102020001000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF02FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF02FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3EBB',
)

// The app changed the fridge 36→37°F; the cloud reported fridgeTemp: 7 (the raw
// value), i.e. raw 08→07. The status block for that change was not captured, so
// this frame is the captured block with only byte [1] mutated 08→07 (and
// [2] 06→05 for a 1°F freezer change) — synthetic, but on the real layout.
const BASE_STATUS = buf(
    '0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF02FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF',
)
function frame10ec(cur: Buffer) {
    return AABBDevice.frame(Buffer.concat([Buffer.from([0x10, 0xec]), BASE_STATUS, cur]))
}

// Real HA-driven write, captured after the build was deployed: the driver sent
// F017 FF08 (36°F), the fridge acked (10 00 17 00) and echoed a 10EC with
// byte [1] 07→08, and the cloud reported fridgeTemp: 8.
const FRAME_FRIDGE_36_AFTER_37 = buf(
    'AA8E10EC0207060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF32BB',
)
const APP_FRIDGE_36 =
    'AA7CF017FF08FFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFA7BB'

// Real HA/app-driven Ice Plus toggles: F017 byte [3] 02=on / 01=off, acked and
// echoed in the 10EC (prev/cur differ only in byte [3]); cloud expressMode
// flipped EXPRESS_ON / OFF in step.
const FRAME_ICE_PLUS_ON = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060202020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)
const FRAME_ICE_PLUS_OFF = buf(
    'AA8E10EC0208060202020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)
// HA-driven toggle, captured after capture was restarted: the driver sent the
// 120-byte AA7C frame and the fridge acked and echoed it (byte [3] 01→02).
// The app/bridge frame for the same toggle was AA7E — identical inner payload
// plus two trailing 0xFF — so both lengths are accepted.
const HA_ICE_PLUS_ON =
    'AA7CF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBEBB'
const APP_ICE_PLUS_ON =
    'AA7EF017FFFFFF02FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBEBB'
const APP_ICE_PLUS_OFF =
    'AA7EF017FFFFFF01FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFBB'

// Freezer 0→-1°F: F017 byte [2] 06→07, acked, echoed in this 10EC (prev/cur
// differ only in byte [2]); cloud reported freezerTemp: 7 (raw).
const FRAME_FREEZER_MINUS_1 = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208070102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)

// HA-driven freezer -1→0°F, captured with capture live: the driver sent the
// 120-byte AA7C frame with byte [2]=06, acked and echoed in this 10EC.
const HA_FREEZER_0 =
    'AA7CF017FFFF06FFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFA5BB'
const FRAME_FREEZER_0_AFTER_MINUS_1 = buf(
    'AA8E10EC0208070102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)

// Sabbath toggles (app-driven, AA7E frames): byte [14] 01=on / 00=off,
// acked and echoed in the 10EC (prev/cur differ only in byte [14]); cloud
// sabbathMode flipped ON / OFF in step.
const FRAME_SABBATH_ON = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF01FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)
const FRAME_SABBATH_OFF = buf(
    'AA8E10EC0208060102020000000001FFFFFF01FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)

// HA-driven Sabbath ON, captured with capture live: the driver sent the
// 120-byte AA7C frame with byte [14]=01, acked and echoed in the 10EC.
const HA_SABBATH_ON =
    'AA7CF017FFFFFFFFFFFFFFFFFFFFFFFFFFFF01FFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFF00FFFFFF1EFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0AFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFBB'

// Smart Learner ON (app toggle): F017 byte [17]=01, echoed in this 10EC
// (prev/cur differ only in byte [17]); cloud smartCareV2: ON.
const FRAME_SMART_LEARNER_ON = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF01FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3CBB',
)
// 10C5 usage report captured from the live unit: door openings total 8,
// door-open time total 50 s (records 0x01 and 0x11).
const FRAME_USAGE = buf(
    'AA3810C5060801000000000802000000000003000000000211000000003212000000000013000000000E210000000000220000000000DBBB',
)

// Night view: app sent F010 (not F017); this 10EC diffs only in byte [30]
// 0→2 (Sunset to sunrise) and the byte [26] sequence counter.
const FRAME_NIGHT_SUNSET = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02000101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02010101FF0200FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF3EBB',
)
// Smart Grid Seasonal→Not In Use: F017 byte [5] 02→00, echoed in this 10EC.
const FRAME_SMART_GRID_OFF = buf(
    'AA8E10EC0208060102020000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02010101FF0200FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102000000000001FFFFFF00FFFF00FFFFFFFFFFFFFF02010101FF0200FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF39BB',
)

// Ice maker off: byte [33] 1→0 in this 10EC (cloud iceMaker2Status: OFF).
const FRAME_ICE_MAKER_OFF = buf(
    'AA8E10EC0208060102030000000001FFFFFF00FFFF00FFFFFFFFFFFFFF022B0101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102030000000001FFFFFF00FFFF00FFFFFFFFFFFFFF022B0101FF0000FF00FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFFEABB',
)
// Ice maker back on (fridge panel): byte [33] 0→1 (cloud: ICE_MAKING).
const FRAME_ICE_MAKER_ON = buf(
    'AA8E10EC0208060102030000000001FFFFFF00FFFF00FFFFFFFFFFFFFF022B0101FF0000FF00FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102030000000001FFFFFF00FFFF00FFFFFFFFFFFFFF022B0101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFFEABB',
)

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
    test('captured door frames decode: 36°F / 0°F, door toggles, filters 88%', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_OPEN)
        assert.equal(props(ha).fridge_setpoint, 36) // 44 - 8
        assert.equal(props(ha).freezer_setpoint, 0) // 6 - 6
        assert.equal(props(ha).door, 'ON')
        assert.equal(props(ha).ice_plus, 'OFF')
        assert.equal(props(ha).sabbath_mode, 'OFF')
        assert.equal(props(ha).fresh_air_filter, 88)
        assert.equal(props(ha).water_filter, 88)
        thinq.emit('data', FRAME_DOOR_CLOSED)
        assert.equal(props(ha).door, 'OFF')
    })

    test('config waits for the temperature unit, then is Fahrenheit', () => {
        const { ha, thinq } = makeDevice()
        assert.equal(ha.devices[DEVICE_ID]?.config, undefined)
        thinq.emit('data', FRAME_DOOR_CLOSED)
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°F')
        assert.equal(components.freezer_setpoint.unit_of_measurement, '°F')
    })

    test('raw 07/05 decode as 37°F / 1°F (the app/cloud-confirmed change)', () => {
        const { ha, thinq } = makeDevice()
        const cur = Buffer.from(BASE_STATUS)
        cur[1] = 0x07 // 37°F
        cur[2] = 0x05 // 1°F
        thinq.emit('data', frame10ec(cur))
        assert.equal(props(ha).fridge_setpoint, 37)
        assert.equal(props(ha).freezer_setpoint, 1)
    })

    test('captured freezer change decodes as -1°F from raw 07', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_FREEZER_MINUS_1)
        assert.equal(props(ha).freezer_setpoint, -1) // 6 - 7
        assert.equal(props(ha).fridge_setpoint, 36) // unchanged
    })

    test('HA freezer write matches the captured AA7C frame byte for byte, and its echo decodes as 0°F', () => {
        const { ha, dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_FREEZER_MINUS_1) // -1°F, so the unit is known
        dev.setProperty('freezer_setpoint', '0')
        assert.equal(lastSent(thinq), HA_FREEZER_0)
        thinq.emit('data', FRAME_FREEZER_0_AFTER_MINUS_1)
        assert.equal(props(ha).freezer_setpoint, 0) // 6 - 6
    })

    test('captured Sabbath toggles decode from the 10EC echo', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_SABBATH_ON)
        assert.equal(props(ha).sabbath_mode, 'ON')
        thinq.emit('data', FRAME_SABBATH_OFF)
        assert.equal(props(ha).sabbath_mode, 'OFF')
    })

    test('HA Sabbath write matches the captured AA7C frame byte for byte', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        dev.setProperty('sabbath_mode', 'ON')
        assert.equal(lastSent(thinq), HA_SABBATH_ON)
        dev.setProperty('sabbath_mode', 'OFF')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 14], 0)
    })

    test('captured Smart Learner toggle decodes from the 10EC echo', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_SMART_LEARNER_ON)
        assert.equal(props(ha).smart_learner, 'ON')
    })

    test('Smart Learner is read-only (no write path)', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        const before = thinq.outbox.length
        dev.setProperty('smart_learner', 'ON')
        assert.equal(thinq.outbox.length, before)
    })

    test('10C5 usage report decodes door openings and door-open time', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_USAGE)
        assert.equal(props(ha).door_openings, 8)
        assert.equal(props(ha).door_open_time, 50)
        assert.equal(props(ha).water_dispensed, 0) // record 0x21 total in the captured report
    })

    test('captured Night view change decodes as Sunset to sunrise', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_NIGHT_SUNSET)
        assert.equal(props(ha).night_view, 'Sunset to sunrise')
        assert.equal(props(ha).smart_grid, 'Seasonal Energy Saver') // byte [5] still 02
    })

    test('captured Smart Grid change decodes as Not In Use, and the write sets byte [5]', () => {
        const { ha, dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_SMART_GRID_OFF)
        assert.equal(props(ha).smart_grid, 'Not In Use')
        dev.setProperty('smart_grid', 'Seasonal Energy Saver')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 5], 2)
        dev.setProperty('smart_grid', 'Peak Energy Saver')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 5], 3)
    })

    test('Night view is read-only (no write path)', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        const before = thinq.outbox.length
        dev.setProperty('night_view', 'Off')
        dev.setProperty('night_view', 'Sunset to sunrise')
        dev.setProperty('night_view', 'Custom')
        dev.setProperty('night_view', 'Every day')
        assert.equal(thinq.outbox.length, before) // read-only: no packet sent
    })

    test('captured Peak change decodes as Peak Energy Saver (byte [5] 0→3)', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit(
            'data',
            buf(
                'AA8E10EC0208060102000000000001FFFFFF00FFFF00FFFFFFFFFFFFFF020C0101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF0208060102030000000001FFFFFF00FFFF00FFFFFFFFFFFFFF020C0101FF0000FF01FF5858FFFFFF01FF00FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF0078FFFFFF2ABB',
            ),
        )
        assert.equal(props(ha).smart_grid, 'Peak Energy Saver')
    })

    test('ice maker status decodes from byte [33]: 0=Off, 1=Making ice, 2=Full', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_ICE_MAKER_OFF)
        assert.equal(props(ha).ice_maker_status, 'Off')
        thinq.emit('data', FRAME_ICE_MAKER_ON)
        assert.equal(props(ha).ice_maker_status, 'Making ice')
        thinq.emit('data', FRAME_DOOR_CLOSED) // baseline block has byte [33] = 2
        assert.equal(props(ha).ice_maker_status, 'Full')
    })

    test('temperature status decodes from bytes [27]/[28] (Well maintained)', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED) // bytes [27]/[28] = 01
        assert.equal(props(ha).fridge_temperature_status, 'Well maintained')
        assert.equal(props(ha).freezer_temperature_status, 'Well maintained')
    })

    test('filter resets write 100 to bytes [35]/[36]', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        dev.setProperty('fresh_air_filter_reset', '')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 35], 100)
        dev.setProperty('water_filter_reset', '')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 36], 100)
    })

    test('display lock decodes from byte [10] (1=unlocked)', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED) // [10]=01
        assert.equal(props(ha).display_lock, 'OFF') // unlocked
    })

    test('captured HA write: 10EC echo of FF08 decodes as 36°F', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_FRIDGE_36_AFTER_37)
        assert.equal(props(ha).fridge_setpoint, 36) // 44 - 8
        assert.equal(props(ha).freezer_setpoint, 0)
    })

    test('captured Ice Plus toggles decode from the 10EC echo', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_ICE_PLUS_ON)
        assert.equal(props(ha).ice_plus, 'ON')
        thinq.emit('data', FRAME_ICE_PLUS_OFF)
        assert.equal(props(ha).ice_plus, 'OFF')
    })

    test('Ice Plus write matches the captured HA frame byte for byte', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        dev.setProperty('ice_plus', 'ON')
        assert.equal(lastSent(thinq), HA_ICE_PLUS_ON)
        // the app/bridge frame for the same toggle differs only by two trailing 0xFF
        assert.equal(
            buf(APP_ICE_PLUS_ON).subarray(2, -4).toString('hex'),
            buf(HA_ICE_PLUS_ON).subarray(2, -2).toString('hex'),
        )
        dev.setProperty('ice_plus', 'OFF')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 3], 1)
    })

    test('fridge setpoint write matches the captured HA frame byte for byte', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        dev.setProperty('fridge_setpoint', '36')
        assert.equal(lastSent(thinq), APP_FRIDGE_36)
    })

    test('setpoint writes encode the raw values (family F017 template)', () => {
        const { dev, thinq } = makeDevice()
        thinq.emit('data', FRAME_DOOR_CLOSED)
        dev.setProperty('fridge_setpoint', '37')
        // outbox holds the AA-framed packet: inner byte i is at frame offset 4 + i
        const fridge = thinq.outbox[thinq.outbox.length - 1]
        assert.equal(fridge[4 + 1], 0x07) // 44 - 37
        assert.equal(fridge[4 + 8], 0x00) // °F
        dev.setProperty('freezer_setpoint', '1')
        const freezer = thinq.outbox[thinq.outbox.length - 1]
        assert.equal(freezer[4 + 2], 0x05) // 6 - 1
        dev.setProperty('ice_plus', 'ON')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 3], 2)
        dev.setProperty('sabbath_mode', 'ON')
        assert.equal(thinq.outbox[thinq.outbox.length - 1][4 + 14], 1)
    })
})
