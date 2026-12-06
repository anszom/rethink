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

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq }
}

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
})
