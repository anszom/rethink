import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F_V7_F___W.B_2QEUK'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'F_V7_F___W.B_2QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '2.10.123' }

// Real captures from a CV50V6S2EE, each the packet the panel change produced.

// The answer to the F0 ED status request, nothing selected yet.
const STANDBY_EB = buf('AA2620EB001F0100000000000000000000000000000000000000002C00430000000000003FBB')
// Three minutes later the machine switched itself off.
const OFF_EC = buf(
    'AA4620EC001F0100000000000000000000000000000000000000002C0043000000000000001F0000000000000000000000000000000000000001002C00430000000000004FBB',
)
// Dial turned to Cotton: 4:00, 40 °C, 1400 rpm (index 10), normal rinse.
const COTTON_EC = buf(
    'AA4620EC001F0100000000000000000000000000000000000000002C0043000000000000001F01040004000100030A0401000000000001000300002C004300000400000068BB',
)
// Two more steps, past Eco 40-60, to TurboWash 59: 0:59, 40 °C, 1200 rpm.
const TURBO59_EC = buf(
    'AA4620EC001F01031E031E0400030A0401000000000000000300002C0043000002000000001F01003B003B320003090401000000010000000100002C004300000100000066BB',
)
// Temperature raised to 60 °C.
const TEMP60_EC = buf(
    'AA4620EC001F01003B003B320003090401000000010000000100002C0043000001000000001F0101110111320003090601000000010000000200002C004300000100000016BB',
)
// Spin raised to 1400 rpm.
const SPIN1400_EC = buf(
    'AA4620EC001F0101110111320003090601000000010000000200002C0043000001000000001F01011401143200030A0601000000010000000200002C0043000001000000AEBB',
)
// Rinse+ pressed.
const RINSE_PLUS_EC = buf(
    'AA4620EC001F01011401143200030A0601000000010000000200002C0043000001000000001F01012101213200030A0602000000010000000300002C00430000020000004ABB',
)
// Child lock engaged.
const CHILD_LOCK_EC = buf(
    'AA4620EC001F01012101213200030A0602000000010000000300002C0043000002000000001F01012101213200030A0602000000018000000300002C0043000002000000E9BB',
)
// Powered off with the child lock still on.
const POWER_OFF_EC = buf(
    'AA4620EC001F01012101213200030A0602000000018000000300002C0043000002000000001F0001210121320000000000000000008000000301002C004300000200000073BB',
)
// TurboWash 59 started from the panel.
const WASHING_EC = buf(
    'AA4620EC001F01003B003B320003090401000000010000000100002C0043000001000000001F06003B003B320003090401000000010220000101002C0043000001000000EFBB',
)

// Door locked six seconds after Start.
const DOOR_LOCKED_EC = buf(
    'AA4620EC001F06003B003B320003090401000000010220000101002C0043000001000000001F06003B003B320003090401000000014220000101002C004300000100000077BB',
)
// Washing to Rinsing, 0x0188 = 392 Wh so far.
const RINSING_EC = buf(
    'AA4620EC001F060017003B320003090401000000014220000101002C0043000001000188001F070016003B320003090001000000014200000106002C004300000100018858BB',
)
// Rinsing to Spinning.
const SPINNING_EC = buf(
    'AA4620EC001F07000A003B320003090001000000014200000106002C004300000100019E001F080009003B320000090000000000004200000107002C004300000100019EABBB',
)
// End: the door is still locked for two seconds, 0x01b3 = 435 Wh for the cycle.
const END_EC = buf(
    'AA4620EC001F080001003B320000090000000000004200000107002C00430000010001B3001F0A0000003B320000000000000000004000000108002C00430000010001B35EBB',
)
// Then it unlocks.
const END_UNLOCKED_EC = buf(
    'AA4620EC001F0A0000003B320000000000000000004000000108002C00430000010001B3001F0A0000003B320000000000000000000000000108002C00430000010001B397BB',
)
// And switches itself off, keeping the energy total.
const OFF_AFTER_WASH_EC = buf(
    'AA4620EC001F0A0000003B320000000000000000000000000108002C00430000010001B3001F000000003B32000000000000000000000000010A002C00430000010001B32FBB',
)

// The dial turned through every position, then the power off.
const DIAL_SWEEP = [
    [
        'Cotton',
        'AA4620EC001F0100000000000000000000000000000000000000002D0043000000000000001F01040004000100030A0401000000000001000300002D00430000040000006ABB',
    ],
    [
        'Eco 40-60',
        'AA4620EC001F01040004000100030A0401000000000001000300002D0043000004000000001F01031E031E0400030A0401000000000000000300002D0043000002000000C9BB',
    ],
    [
        'TurboWash 59',
        'AA4620EC001F01031E031E0400030A0401000000000000000300002D0043000002000000001F01003B003B320003090401000000010000000100002D004300000100000060BB',
    ],
    [
        'Mix',
        'AA4620EC001F01003B003B320003090401000000010000000100002D0043000001000000001F0101150115070003070401000000000001000200002D004300000300000075BB',
    ],
    [
        'Ease Care',
        'AA4620EC001F0101150115070003070401000000000001000200002D0043000003000000001F01030003000200030A0401000000000001000300002D0043000003000000D0BB',
    ],
    [
        'Allergy Care',
        'AA4620EC001F01030003000200030A0401000000000001000300002D0043000003000000001F01023202322D00030A0601000000800000000400002D00430000050000003ABB',
    ],
    [
        'Baby Steam Care',
        'AA4620EC001F01023202322D00030A0601000000800000000400002D0043000005000000001F01023B023B2C0003070601000000900000000400002D0043000004000000C8BB',
    ],
    // Download Cycle, holding Dry 30
    [
        'Drying',
        'AA4620EC001F01023B023B2C0003070601000000900000000400002D0043000004000000001F01001E001E180000000000030000000000000100432D004300000000000053BB',
    ],
    [
        'Drum Clean',
        'AA4620EC001F01001E001E180000000000030000000000000100432D0043000000000000001F01010C010C120003010601000000000000000300002D0043000002000000A6BB',
    ],
    [
        'Wash + Dry',
        'AA4620EC001F01010C010C120003010601000000000000000300002D0043000002000000001F01063406341300030A0401020000000000000400002D0043000004000000AEBB',
    ],
    [
        'Drying',
        'AA4620EC001F01063406341300030A0401020000000000000400002D0043000004000000001F0100370037180000000000020000000000000600002D004300000000000018BB',
    ],
    [
        'Quick 14',
        'AA4620EC001F0100370037180000000000020000000000000600002D0043000000000000001F01000E000E0C0003020201000000010000000000002D004300000100000089BB',
    ],
    [
        'Wool',
        'AA4620EC001F01000E000E0C0003020201000000010000000000002D0043000001000000001F01002400241B0003050301000000000000000100002D004300000300000094BB',
    ],
    [
        'Delicate',
        'AA4620EC001F01002400241B0003050301000000000000000100002D0043000003000000001F01002D002D200003050201000000000000000100002D00430000030000004DBB',
    ],
] as const

// Cotton, temperature stepped 40 → 60 → 95 → Cold → 20 → 30, then spin 1400 → No → 400 → 800 → 1000 → 1200.
const TEMP_SWEEP = [
    [
        '60 °C',
        'AA4620EC001F01040004000100030A0401000000000001000300002D0043000004000000001F01031703170100030A0601000000000001000400002D0043000004000000C4BB',
    ],
    [
        '95 °C',
        'AA4620EC001F01031703170100030A0601000000000001000400002D0043000004000000001F01032103210100030A0701000000000001000400002D004300000400000080BB',
    ],
    [
        'Cold',
        'AA4620EC001F01032103210100030A0701000000000001000400002D0043000004000000001F01012B012B0100030A0101000000000001000100002D0043000004000000A4BB',
    ],
    [
        '20 °C',
        'AA4620EC001F01012B012B0100030A0101000000000001000100002D0043000004000000001F01013501350100030A0201000000000001000100002D004300000400000058BB',
    ],
    [
        '30 °C',
        'AA4620EC001F01013501350100030A0201000000000001000100002D0043000004000000001F01020302030100030A0301000000000001000200002D004300000400000097BB',
    ],
] as const
const SPIN_SWEEP = [
    [
        'No spin',
        'AA4620EC001F01020302030100030A0301000000000001000200002D0043000004000000001F0101300130010003010301000000000001000100002D0043000004000000E5BB',
    ],
    [
        '400 rpm',
        'AA4620EC001F0101300130010003010301000000000001000100002D0043000004000000001F0101330133010003020301000000000001000200002D004300000400000053BB',
    ],
    [
        '800 rpm',
        'AA4620EC001F0101330133010003020301000000000001000200002D0043000004000000001F0101350135010003050301000000000001000200002D004300000400000040BB',
    ],
    [
        '1000 rpm',
        'AA4620EC001F0101350135010003050301000000000001000200002D0043000004000000001F01013A013A010003070301000000000001000200002D00430000040000007DBB',
    ],
    [
        '1200 rpm',
        'AA4620EC001F01013A013A010003070301000000000001000200002D0043000004000000001F01013A013A010003090301000000000001000200002D004300000400000063BB',
    ],
] as const

// Cotton, then Intensive, Rinse+ and Dry pressed in turn.
const INTENSIVE_EC = buf(
    'AA4620EC001F01040004000100030A0401000000000001000300002D0043000004000000001F01032303230100040A0401000000000001000300002D0043000004000000F2BB',
)
const DRY_EC = buf(
    'AA4620EC001F01033303330100040A0402000000000001000300002D0043000005000000001F01060006000100040A0402020000000001000400002D004300000500000086BB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

const hex = (b: Buffer) => b.toString('hex').toUpperCase()

describe(MODEL_ID, () => {
    test('a single EB record is read', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', STANDBY_EB)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Standby')
    })

    test('off: power OFF, settings and times not published', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', OFF_EC)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.power, 'OFF')
        assert.equal(props.status, 'Off')
        assert.equal(props.course, 'None')
        assert.equal(props.remaining_time, 'None')
    })

    test('the new record of an EC pair is read', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', COTTON_EC)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.power, 'ON')
        assert.equal(props.status, 'Standby')
        assert.equal(props.course, 'Cotton')
        assert.equal(props.temp, '40 °C')
        assert.equal(props.spin, '1400 rpm')
        assert.equal(props.rinse, 'Normal')
        assert.equal(props.remaining_time, 4 * 60)
        assert.equal(props.initial_time, 4 * 60)
    })

    test('course, temperature, spin and rinse follow the panel', () => {
        const { ha, thinq } = makeDevice()
        const props = () => ha.devices[DEVICE_ID].properties

        thinq.emit('data', TURBO59_EC)
        assert.equal(props().course, 'TurboWash 59')
        assert.equal(props().spin, '1200 rpm')
        assert.equal(props().remaining_time, 59)

        thinq.emit('data', TEMP60_EC)
        assert.equal(props().temp, '60 °C')
        assert.equal(props().remaining_time, 60 + 17)

        thinq.emit('data', SPIN1400_EC)
        assert.equal(props().spin, '1400 rpm')

        thinq.emit('data', RINSE_PLUS_EC)
        assert.equal(props().rinse, 'Rinse+')
        assert.equal(props().remaining_time, 60 + 33)
    })

    test('child lock bit, also kept while off', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', RINSE_PLUS_EC)
        assert.equal(ha.devices[DEVICE_ID].properties.child_lock, 'ON') // unlocked
        thinq.emit('data', CHILD_LOCK_EC)
        assert.equal(ha.devices[DEVICE_ID].properties.child_lock, 'OFF') // locked
        thinq.emit('data', POWER_OFF_EC)
        assert.equal(ha.devices[DEVICE_ID].properties.power, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.child_lock, 'OFF')
    })

    test('every dial position maps to its course', () => {
        const { ha, thinq } = makeDevice()
        for (const [course, packet] of DIAL_SWEEP) {
            thinq.emit('data', buf(packet))
            assert.equal(ha.devices[DEVICE_ID].properties.course, course)
        }
    })

    test('every temperature and spin step', () => {
        const { ha, thinq } = makeDevice()
        for (const [temp, packet] of TEMP_SWEEP) {
            thinq.emit('data', buf(packet))
            assert.equal(ha.devices[DEVICE_ID].properties.temp, temp)
        }
        for (const [spin, packet] of SPIN_SWEEP) {
            thinq.emit('data', buf(packet))
            assert.equal(ha.devices[DEVICE_ID].properties.spin, spin)
        }
    })

    test('soil level and drying', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', COTTON_EC)
        assert.equal(ha.devices[DEVICE_ID].properties.soil, 'Normal')
        assert.equal(ha.devices[DEVICE_ID].properties.dry, 'Off')
        thinq.emit('data', INTENSIVE_EC)
        assert.equal(ha.devices[DEVICE_ID].properties.soil, 'Intensive')
        thinq.emit('data', DRY_EC)
        assert.equal(ha.devices[DEVICE_ID].properties.dry, 'Auto')
    })

    test('a whole wash: states, door lock and energy', () => {
        const { ha, thinq } = makeDevice()
        const props = () => ha.devices[DEVICE_ID].properties

        thinq.emit('data', WASHING_EC)
        assert.equal(props().door_lock, 'ON') // not yet locked
        thinq.emit('data', DOOR_LOCKED_EC)
        assert.equal(props().door_lock, 'OFF') // locked

        thinq.emit('data', RINSING_EC)
        assert.equal(props().status, 'Rinsing')
        assert.equal(props().energy, 392)

        thinq.emit('data', SPINNING_EC)
        assert.equal(props().status, 'Spinning')
        assert.equal(props().remaining_time, 9)

        thinq.emit('data', END_EC)
        assert.equal(props().status, 'End')
        assert.equal(props().remaining_time, 0)
        assert.equal(props().door_lock, 'OFF')
        assert.equal(props().energy, 435)

        thinq.emit('data', END_UNLOCKED_EC)
        assert.equal(props().door_lock, 'ON')

        thinq.emit('data', OFF_AFTER_WASH_EC)
        assert.equal(props().power, 'OFF')
        assert.equal(props().energy, 435)
    })

    test('started cycle reports Washing', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', WASHING_EC)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Washing')
        assert.equal(props.course, 'TurboWash 59')
        assert.equal(props.remaining_time, 59)
    })

    // The frames as sent to the washer from rethink, each acked and followed by the expected state.
    test('power on and off', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.setProperty('power', 'ON')
        dev.setProperty('power', 'OFF')
        assert.deepEqual(thinq.outbox.map(hex), ['AA08F02A010098BB', 'AA09F0240101009CBB'])
    })

    test('start and pause', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.setProperty('start', '')
        dev.setProperty('pause', '')
        assert.deepEqual(thinq.outbox.map(hex), ['AA09F02405010098BB', 'AA09F02404010099BB'])
    })

    test('unknown property sends nothing', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.setProperty('resume', '')
        assert.deepEqual(thinq.outbox, [])
    })
})
