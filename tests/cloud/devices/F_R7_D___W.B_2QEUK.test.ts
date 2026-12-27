import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F_R7_D___W.B_2QEUK'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'F_R7_D___W.B_2QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '2.10.123' }

// All frames below are verbatim captures from one unit, each checked against what its panel showed.

// Reply to the F0ED status request: idle, no course selected, 24 cycles.
const SAMPLE_STANDBY = buf('AA2620EB001F0100000000000000000000000000004200000000001800790000000000009BBB')

// Dial turned to Wash + Dry: 6h32, soil 3, 1400 rpm, 40 °C, drying Auto.
const SAMPLE_WASH_DRY_SELECTED = buf(
    'AA4620EC001F010032003218000000000002000000000000060000180079000000000000001F01062006201300030A04010200000000000004000018007900000400000008BB',
)

// Drying course started: 50 min, drying Auto.
const SAMPLE_DRYING_START = buf(
    'AA4620EC001F010032003218000000000002000000000000060000180079000000000000001F090032003218000000000002000000022000010100180079000000000000D9BB',
)

// Three minutes into drying: the auto program re-estimated to 66 min, 64 left, 45 Wh used.
const SAMPLE_DRYING = buf(
    'AA4620EC001F09010401061800000000000200000042000001040018007900000000002C001F09010401061800000000000200000042000001040018007900000000002DF4BB',
)

// Drying finished: End with no time left, 700 Wh for the cycle.
const SAMPLE_END = buf(
    'AA4620EC001F0900010106180000000000020000004200000104001800790000000002BC001F0A00000106180000000000020000004000000109001800790000000002BCEABB',
)

// 29 s after End the drum starts tumbling against creases until the door is opened.
const SAMPLE_COOL_DOWN = buf(
    'AA4620EC001F0A00000106180000000000020000004000000109001800790000000002BC001F0B0000010618000000000002000000400000010A001800790000000002BC91BB',
)

// Child lock on, then off again, from the panel in Standby.
const SAMPLE_CHILD_LOCK_ON = buf(
    'AA4620EC001F0100000106000000000000000000000000000600001900790000000002BD001F0100000106000000000000000000008000000600001900790000000002BD2DBB',
)
const SAMPLE_CHILD_LOCK_OFF = buf(
    'AA4620EC001F0100000106000000000000000000008000000600001900790000000002BD001F0100000106000000000000000000000000000600001900790000000002BD2DBB',
)

// Cotton chosen and Remote Start armed; the door lock engages five seconds later.
const SAMPLE_REMOTE_START_DOOR_LOCKED = buf(
    'AA4620EC001F01033003300100030A0401000000000201000300001900790000040002BD001F01033003300100030A0401000000004201000300001900790000040002BD71BB',
)

// Remote Start turned off: the remote start bit clears while the door stays locked (status reply)...
const SAMPLE_REMOTE_START_OFF = buf('AA2620EB001F01033003300100030A0401000000004001000300001900790000040002BD58BB')

// ...and two seconds later the door unlocks.
const SAMPLE_REMOTE_START_OFF_DOOR_UNLOCKED = buf(
    'AA4620EC001F01033003300100030A0401000000004001000300001900790000040002BD001F01033003300100030A0401000000000001000300001900790000040002BD75BB',
)

// Quick 30 armed for Remote Start, then started by F024050100.
const SAMPLE_REMOTE_STARTED = buf(
    'AA4620EC001F01001E001E220003050201000000004200000100001900790000020002BD001F06001E001E220003050201000000004220000301001900790000020002BD37BB',
)

// The same course paused by F024040100.
const SAMPLE_REMOTE_PAUSED = buf(
    'AA4620EC001F06001E001E22000305020100000000422000010100190079000002000000001F02001E001E22000305020100000000420000010600190079000002000000BCBB',
)

// Cotton at 60 °C and 1000 rpm with Rinse+, Dry, Delay End 3 h and then Pre Wash chosen on the panel.
const SAMPLE_OPTIONS_SELECTED = buf(
    'AA4620EC001F010706070601000407060202030000000100050000190079000005000000001F0107170717010004070602020300400001000500001900790000050000006BBB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('config withholds what the record or the unit does not carry', () => {
        const { ha } = makeDevice()
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, unknown>
        for (const c of ['detergent', 'softener', 'turbowash', 'eco_hybrid', 'steam', 'error', 'error_message'])
            assert.equal(components[c], undefined, `component ${c} withheld`)
        for (const c of ['status', 'remote_start', 'door_lock', 'child_lock', 'prewash', 'extra_rinse', 'delay_end'])
            assert.ok(components[c], `component ${c} present`)
    })

    test('standby status reply decodes', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_STANDBY)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.power, 'ON')
        assert.equal(props.status, 'Standby')
        assert.equal(props.cycles, 24)
        assert.equal(props.remaining_time, 0)
        assert.equal(props.detergent, undefined)
        assert.equal(props.softener, undefined)
    })

    test('Wash + Dry selection decodes course, time and wash options', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_WASH_DRY_SELECTED)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Standby')
        assert.equal(props.course, 'Wash + Dry')
        assert.equal(props.initial_time, 392)
        assert.equal(props.remaining_time, 392)
        assert.equal(props.spin, '1400 rpm')
        assert.equal(props.temp, '40 °C')
        assert.equal(props.drying_mode, 'Auto')
    })

    test('Drying course start decodes status, course and time', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DRYING_START)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Drying')
        assert.equal(props.course, 'Drying')
        assert.equal(props.drying_mode, 'Auto')
        assert.equal(props.initial_time, 50)
        assert.equal(props.remaining_time, 50)
    })

    test('mid-drying frame decodes the re-estimated time and the energy counter', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DRYING)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Drying')
        assert.equal(props.initial_time, 66)
        assert.equal(props.remaining_time, 64)
        assert.equal(props.energy, 45)
    })

    test('end of drying decodes End, then Cool down', () => {
        const { ha, thinq } = makeDevice()
        const props = ha.devices[DEVICE_ID].properties
        thinq.emit('data', SAMPLE_END)
        assert.equal(props.status, 'End')
        assert.equal(props.remaining_time, 0)
        assert.equal(props.energy, 700)
        thinq.emit('data', SAMPLE_COOL_DOWN)
        assert.equal(props.status, 'Cool down')
        assert.equal(props.remaining_time, 0)
    })

    test('child lock decodes from the panel toggle', () => {
        const { ha, thinq } = makeDevice()
        const props = ha.devices[DEVICE_ID].properties
        thinq.emit('data', SAMPLE_CHILD_LOCK_ON)
        assert.equal(props.child_lock, 'ON')
        thinq.emit('data', SAMPLE_CHILD_LOCK_OFF)
        assert.equal(props.child_lock, 'OFF')
    })

    test('remote start and door lock decode as they engage and release', () => {
        const { ha, thinq } = makeDevice()
        const props = ha.devices[DEVICE_ID].properties
        thinq.emit('data', SAMPLE_REMOTE_START_DOOR_LOCKED)
        assert.equal(props.remote_start, 'ON')
        assert.equal(props.door_lock, 'OFF') // HA's lock class: OFF is locked
        assert.equal(props.course, 'Cotton')
        thinq.emit('data', SAMPLE_REMOTE_START_OFF)
        assert.equal(props.remote_start, 'OFF')
        assert.equal(props.door_lock, 'OFF')
        thinq.emit('data', SAMPLE_REMOTE_START_OFF_DOOR_UNLOCKED)
        assert.equal(props.door_lock, 'ON')
    })

    test('a remotely started and paused course decodes', () => {
        const { ha, thinq } = makeDevice()
        const props = ha.devices[DEVICE_ID].properties
        thinq.emit('data', SAMPLE_REMOTE_STARTED)
        assert.equal(props.status, 'Washing')
        assert.equal(props.course, 'Quick 30')
        assert.equal(props.remaining_time, 30)
        thinq.emit('data', SAMPLE_REMOTE_PAUSED)
        assert.equal(props.status, 'Paused')
        assert.equal(props.door_lock, 'OFF')
    })

    test('panel options decode', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_OPTIONS_SELECTED)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.course, 'Cotton')
        assert.equal(props.temp, '60 °C')
        assert.equal(props.spin, '1000 rpm')
        assert.equal(props.drying_mode, 'Auto')
        assert.equal(props.extra_rinse, 'ON')
        assert.equal(props.delay_end, 3)
        assert.equal(props.prewash, 'ON')
        assert.equal(props.initial_time, 443)
    })

    test("F_VB_F's 39-byte record is not taken for this model's", () => {
        const { ha, thinq } = makeDevice()
        thinq.emit(
            'data',
            buf(
                'AA5420EC00250100370037180000000000020000000000000600000B006400000000002D00002A1E00000100250900370037180000000000020000000220000101000B006400000000002D00002A1E004001F7BB',
            ),
        )
        assert.equal(ha.devices[DEVICE_ID].properties.status, undefined)
    })
})
