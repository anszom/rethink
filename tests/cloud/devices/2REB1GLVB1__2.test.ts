import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2REB1GLVB1__2'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2REB1GLVB1__2'
const META: Metadata = { modelId: MODEL_ID, modelName: '2REB1GLVB1__2', swVersion: '1.0' }

// Real packet captures from a 2REB1GLVB1__2 fridge (issue #39, log.txt - single capture available).
// STATUS_LENGTH = 17. Frame:
//   AA 0x17 10 EB <17 status bytes> <cksum> BB

// All existing data appears to indicate that the 17 bytes match other fridges' data.

// Initial status - fridge=3C, freezer=-18C, unit=C, expressFreeze=1 (off), door closed (encoded as 2!).
const SAMPLE_INITIAL = buf('AA1710EB020504010000000201000100000000000099BB')

// Eco Friendly toggled from the LG app through the rethink bridge. 10EC status deltas (previous
// block, then current block) and the exact F017 commands the app sent.
const FRAME_ECO_ON = buf('AA2810EC02070401000000020100010000000000000207040100000002010001000100000000A6BB')
const FRAME_ECO_OFF = buf('AA2810EC02070401000000020100010001000000000207040100000002010001000000000000A6BB')
const APP_ECO_ON = 'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFF01FFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFEBBB'
const APP_ECO_OFF = 'AA2FF017FFFFFFFFFFFFFFFFFFFFFFFF00FFFFFFFFFFFFFFFF000000FFFF00FFFFFFFF00FFFFFFFFFFFFFFFFFFE8BB'

// Door test on a GBB62PZ5CN1, captured through the rethink bridge: every 10A8 frame and 10EC delta in
// arrival order. 10A8 01 follows the fridge (top) door. 10A8 02 follows the freezer (bottom) door, but on
// this model it also changes whenever the fridge door moves. 10A8 00 00 arrives every ~5.5 s regardless.
const FRIDGE_OPEN = 'AA0810A8010139BB'
const FRIDGE_CLOSE = 'AA0810A801003EBB'
const FREEZER_OPEN = 'AA0810A8020138BB'
const FREEZER_CLOSE = 'AA0810A8020039BB'
const IDLE = 'AA0810A800003FBB'
const DELTA_OPEN = 'AA2810EC02040201000000020100020000000000000204020100000001010002000000000000BCBB'
const DELTA_CLOSE = 'AA2810EC02040201000000010100020000000000000204020100000002010002000000000000BCBB'
const INITIAL_CLOSED = buf('AA1710EB02040201000000020100020000000000009FBB')
// From a 2REB1GLVB1___ whose status always has 0 in the door byte, even with the fridge door open.
const STATUS_WITHOUT_DOOR = buf('AA1710EB020604010000000001000100010000000099BB')

// [frame, expected [fridge_door, freezer_door, door] after it]
type DoorStep = [string, [string, string, string]]
const DOOR_CAPTURES: Record<string, DoorStep[]> = {
    'fridge door alone': [
        [FRIDGE_OPEN, ['ON', 'OFF', 'OFF']],
        [FREEZER_OPEN, ['ON', 'OFF', 'OFF']],
        [DELTA_OPEN, ['ON', 'OFF', 'ON']],
        [IDLE, ['ON', 'OFF', 'ON']],
        [IDLE, ['ON', 'OFF', 'ON']],
        [FREEZER_CLOSE, ['ON', 'OFF', 'ON']],
        [FRIDGE_CLOSE, ['OFF', 'OFF', 'ON']],
        [IDLE, ['OFF', 'OFF', 'ON']],
        [DELTA_CLOSE, ['OFF', 'OFF', 'OFF']],
    ],
    'freezer door alone': [
        [FREEZER_OPEN, ['OFF', 'ON', 'OFF']],
        [DELTA_OPEN, ['OFF', 'ON', 'ON']],
        [IDLE, ['OFF', 'ON', 'ON']],
        [FREEZER_CLOSE, ['OFF', 'OFF', 'ON']],
        [DELTA_CLOSE, ['OFF', 'OFF', 'OFF']],
    ],
    // The freezer door closes at the fourth 10A8 02 frame, but while the fridge door is open that frame
    // looks the same as the ones the fridge door causes, so the freezer reads closed with the fridge door.
    'both doors, freezer closed first': [
        [FREEZER_OPEN, ['OFF', 'ON', 'OFF']],
        [FRIDGE_OPEN, ['ON', 'ON', 'OFF']],
        [IDLE, ['ON', 'ON', 'OFF']],
        [DELTA_OPEN, ['ON', 'ON', 'ON']],
        [FREEZER_CLOSE, ['ON', 'ON', 'ON']],
        [FREEZER_OPEN, ['ON', 'ON', 'ON']],
        [IDLE, ['ON', 'ON', 'ON']],
        [FREEZER_CLOSE, ['ON', 'ON', 'ON']],
        [FREEZER_OPEN, ['ON', 'ON', 'ON']],
        [FRIDGE_CLOSE, ['OFF', 'ON', 'ON']],
        [FREEZER_CLOSE, ['OFF', 'OFF', 'ON']],
        [DELTA_CLOSE, ['OFF', 'OFF', 'OFF']],
    ],
    'both doors, fridge closed first': [
        [FREEZER_OPEN, ['OFF', 'ON', 'OFF']],
        [DELTA_OPEN, ['OFF', 'ON', 'ON']],
        [FRIDGE_OPEN, ['ON', 'ON', 'ON']],
        [FREEZER_CLOSE, ['ON', 'ON', 'ON']],
        [FREEZER_OPEN, ['ON', 'ON', 'ON']],
        [IDLE, ['ON', 'ON', 'ON']],
        [FREEZER_CLOSE, ['ON', 'ON', 'ON']],
        [FREEZER_OPEN, ['ON', 'ON', 'ON']],
        [IDLE, ['ON', 'ON', 'ON']],
        [FRIDGE_CLOSE, ['OFF', 'ON', 'ON']],
        [FREEZER_CLOSE, ['OFF', 'OFF', 'ON']],
        [DELTA_CLOSE, ['OFF', 'OFF', 'OFF']],
    ],
}

function makeDevice(meta = META) {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, meta)
    const dev = new DUT(ha.asConnection(), thinq, meta)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('config not published until a status frame establishes the unit', () => {
        const { ha } = makeDevice()
        assert.equal(ha.devices[DEVICE_ID], undefined)
    })

    test('0x10EB initial status: publishes Celsius config and decodes setpoints', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)

        const dev = ha.devices[DEVICE_ID]
        assert.ok(dev?.config, 'config published')

        const components = dev.config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fridge_setpoint.unit_of_measurement, '°C')
        assert.equal(components.fridge_setpoint.min, 1)
        assert.equal(components.fridge_setpoint.max, 7)
        assert.equal(components.freezer_setpoint.unit_of_measurement, '°C')
        assert.equal(components.freezer_setpoint.min, -23)
        assert.equal(components.freezer_setpoint.max, -15)

        assert.equal(dev.properties.fridge_setpoint, 3) // 8 - 5
        assert.equal(dev.properties.freezer_setpoint, -18) // -14 - 4
        assert.equal(dev.properties.door, 'OFF') // captured byte [7]=2 - also closed
        assert.equal(dev.properties.express_cool, 'OFF')
        assert.equal(dev.properties.express_freeze, 'OFF')
    })

    test('frames not matching the AA..BB envelope are ignored', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', buf('001122'))
        assert.equal(ha.devices[DEVICE_ID], undefined)
    })

    test('frames with unrecognised inner shape are ignored', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', buf('AA08109901020304BB'))
        assert.equal(ha.devices[DEVICE_ID], undefined)
    })

    test('start() sends the F0ED status-query packet on the wire', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.start()
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), 'AA0EF0ED1211010000010400EBBB')
    })

    test('HA write fridge_setpoint=4C', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('fridge_setpoint', '4')
        const pkt = thinq.outbox[0]
        // Frame layout: AA <len> F0 17 [17-byte status] <cksum> BB.
        // Status index 0 lands at packet offset 4.
        assert.equal(pkt[2], 0xf0)
        assert.equal(pkt[3], 0x17)
        assert.equal(pkt[4 + 1], 4) // fridgeSetpoint
        assert.equal(pkt[4 + 8], 1) // tempUnit = C
        assert.equal(pkt[4 + 2], 0xff) // freezerSetpoint untouched
    })

    test('HA write freezer_setpoint=-20C', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('freezer_setpoint', '-20')
        const pkt = thinq.outbox[0]
        assert.equal(pkt[4 + 2], 6)
        assert.equal(pkt[4 + 1], 0xff) // fridgeSetpoint untouched
        assert.equal(pkt[4 + 8], 1) // unit = C
    })

    test('HA write express_cool=ON', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('express_cool', 'ON')
        const pkt = thinq.outbox[0]
        assert.equal(pkt[4 + 16], 1)
    })

    test('HA write express_freeze=ON', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('express_freeze', 'ON')
        const pkt = thinq.outbox[0]
        assert.equal(pkt[4 + 3], 2) // expressFreeze field
    })

    test('0x10EC status decodes Eco Friendly', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_ECO_ON)
        assert.equal(ha.devices[DEVICE_ID].properties.eco_friendly, 'ON')
        thinq.emit('data', FRAME_ECO_OFF)
        assert.equal(ha.devices[DEVICE_ID].properties.eco_friendly, 'OFF')
    })

    test('HA write eco_friendly reproduces the LG app command', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('eco_friendly', 'ON')
        assert.equal(hex(thinq.outbox[0]), APP_ECO_ON)
        dev.setProperty('eco_friendly', 'OFF')
        assert.equal(hex(thinq.outbox[1]), APP_ECO_OFF)
    })

    for (const [name, steps] of Object.entries(DOOR_CAPTURES)) {
        test(`10A8 door frames, ${name}`, () => {
            const { ha, thinq } = makeDevice()
            thinq.emit('data', INITIAL_CLOSED)
            const state = ha.devices[DEVICE_ID].properties
            assert.deepEqual([state.fridge_door, state.freezer_door, state.door], ['OFF', 'OFF', 'OFF'])
            for (const [index, [frame, expected]] of steps.entries()) {
                thinq.emit('data', buf(frame))
                assert.deepEqual([state.fridge_door, state.freezer_door, state.door], expected, `frame ${index}`)
            }
        })
    }

    test('a status without door state leaves the doors to the 10A8 frames', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', STATUS_WITHOUT_DOOR)
        const state = ha.devices[DEVICE_ID].properties

        thinq.emit('data', buf(FRIDGE_OPEN))
        assert.deepEqual([state.fridge_door, state.door], ['ON', 'ON'])

        thinq.emit('data', STATUS_WITHOUT_DOOR)
        assert.deepEqual([state.fridge_door, state.door], ['ON', 'ON'])

        thinq.emit('data', buf(FRIDGE_CLOSE))
        assert.deepEqual([state.fridge_door, state.door], ['OFF', 'OFF'])
    })

    // 2REB1GLVB1___ never sends compartment 2. The door byte works on a GW-B509NLDF (issue #313) and is always
    // 0 on a GBB92MCAXP; both captures are [initial status, door open, door close].
    const ALIAS_CAPTURES = {
        'GW-B509NLDF': [
            ['AA1710EB02040301000000020100010000000000009FBB'],
            [FRIDGE_OPEN, 'AA2810EC02040301000000020100010000000000000204030100000001010001000000000000BCBB', IDLE],
            [FRIDGE_CLOSE, 'AA2810EC02040301000000010100010000000000000204030100000002010001000000000000BCBB', IDLE],
        ],
        GBB92MCAXP: [['AA1710EB02060401000000000100010000000000009EBB'], [FRIDGE_OPEN, IDLE], [FRIDGE_CLOSE, IDLE]],
    }
    for (const [name, [initial, open, close]] of Object.entries(ALIAS_CAPTURES)) {
        test(`2REB1GLVB1___ follows the fridge door without a freezer door, ${name}`, () => {
            const { ha, thinq } = makeDevice({ ...META, modelId: '2REB1GLVB1___', modelName: '2REB1GLVB1___' })
            const feed = (frames: string[]) => frames.forEach((frame) => thinq.emit('data', buf(frame)))
            feed(initial)
            const { config, properties } = ha.devices[DEVICE_ID]
            feed(open)
            assert.deepEqual([properties.fridge_door, properties.door], ['ON', 'ON'])
            feed(close)
            assert.deepEqual([properties.fridge_door, properties.door], ['OFF', 'OFF'])

            assert.ok(!('freezer_door' in (config!.components as object)))
            assert.ok(!('freezer_door' in properties))
        })
    }

    test('HA write to unknown property emits no packet', () => {
        const { thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_INITIAL)
        thinq.resetRecorder()

        dev.setProperty('nonsense', 'whatever')
        assert.equal(thinq.outbox.length, 0)
    })
})
