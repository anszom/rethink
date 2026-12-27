import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import D32011 from '@/cloud/devices/D32011'
import AABBDevice from '@/cloud/devices/aabb_device'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'
import { type Metadata } from '@/cloud/thinq'

// The frames below are the 0x32-family status records captured off a live ADFD5448AT (ThinQ model
// D32011) through a bridge wire capture. Each is the inner payload (class byte 0x32, then the
// record); the appliance wraps these in an AA...BB envelope, which the device strips before
// processAABB sees them.
const meta: Metadata = { modelId: 'D32011', modelName: 'D32011', swVersion: 'SAA41263710' }

// Ready, door closed, Normal selected with Energy Saver on. flags1 0x64 = rinse refill (0x04) +
// machine-clean reminder (0x20) + clean light (0x40); rinse level 2, softening 0; 2:37 estimate.
const READY_NORMAL = buf('32 EB 08 18 01 00 00 02 25 05 00 02 25 00 00 64 02 02 00 01 00 00 00 00 00 00 00 00')
// Same, door open (flags1 0x66).
const READY_DOOR_OPEN = buf('32 EB 08 18 01 00 00 02 25 05 00 02 25 00 00 66 02 02 00 01 00 00 00 00 00 00 00 00')
// Extra Dry + High Temp + Dual Zone + Half Load (upper) all pressed at once: options 0x02|0x04|0x08|0x10|0x40.
const READY_ALL_OPTIONS = buf('32 EB 08 18 01 00 00 02 25 05 00 02 25 00 00 64 5e 02 00 01 00 00 00 00 00 00 00 00')
// Half load = lower basket: options 0x20 (+ the persistent Energy Saver 0x02). Confirmed live by
// toggling the panel off -> top -> bottom against the Energy-Saver-on baseline (0x22 / 0x42 / 0x02).
const READY_HALF_LOWER = buf('32 EB 08 18 01 00 00 02 25 05 00 02 25 00 00 66 22 02 00 01 00 00 00 00 00 00 00 00')
// Half load = upper basket, same Energy-Saver-on baseline: options 0x40|0x02.
const READY_HALF_UPPER = buf('32 EB 08 18 01 00 00 02 25 05 00 02 25 00 00 66 42 02 00 01 00 00 00 00 00 00 00 00')
// Control Lock engaged: flags1 0x65 (child-lock bit 0x01 set).
const READY_LOCKED = buf('32 EB 08 18 01 00 00 02 25 05 00 02 25 00 00 65 02 02 00 01 00 00 00 00 00 00 00 00')
// Course switched to Delicate; the options byte cleared with it (course change resets options).
const READY_DELICATE = buf('32 EB 08 18 01 00 00 01 25 03 00 01 25 00 00 64 00 02 00 01 00 00 00 00 00 00 00 00')
// Powered off: state 0, course and options clear, the persistent flags1 bits survive.
const OFF = buf('32 EB 08 18 00 00 00 00 00 00 00 00 00 00 00 64 00 02 00 00 00 00 00 00 00 00 00 00')
// 0xEC two-record push: the previous record, then the current one (door just opened). Each record is
// [0x08 flag][0x18 length] + the 24-byte body, so the inner is 2 + 26 + 26 = 54 bytes.
const EC_DOOR_OPEN = buf(
    '32 EC 08 18 01 00 00 02 25 05 00 02 25 00 00 64 02 02 00 01 00 00 00 00 00 00 00 00' +
        '08 18 01 00 00 02 25 05 00 02 25 00 00 66 02 02 00 01 00 00 00 00 00 00 00 00',
)

function create() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device('dev', meta)
    const dev = new D32011(ha.asConnection(), thinq, meta)
    return { ha, thinq, dev }
}

// The device receives the AA...BB envelope; wrap the captured inner payload in a valid frame.
const inject = (thinq: MockThinq2Device, inner: Buffer) => thinq.inject(AABBDevice.frame(inner))

describe('D32011', () => {
    test('Ready + Normal + Energy Saver decodes the core and the settings (real capture)', () => {
        const { ha, thinq } = create()
        inject(thinq, READY_NORMAL)
        const p = (c: string) => ha.getProperty('dev', c, 'state')

        assert.equal(p('status'), 'Ready')
        assert.equal(p('process'), 'Idle')
        assert.equal(p('course'), 'Normal')
        assert.equal(p('energy_saver'), 'ON')
        assert.equal(p('extra_dry'), 'OFF')
        assert.equal(p('high_temp'), 'OFF')
        assert.equal(p('dual_zone'), 'OFF')
        assert.equal(p('half_load'), 'Off')
        assert.equal(p('door'), 'OFF')
        assert.equal(p('child_lock'), 'ON') // device_class lock: ON reads as unlocked
        assert.equal(p('rinse_refill'), 'ON')
        assert.equal(p('salt_refill'), 'OFF')

        assert.equal(p('initial_time'), 2 * 60 + 37)
        assert.equal(p('remaining_time'), 2 * 60 + 37)

        // Settings readback: the levels match the modelJson defaults, the reminder bits from flags1.
        assert.equal(p('rinse_level'), 2)
        assert.equal(p('softening_level'), 0)
        assert.equal(p('chime_sound'), 'OFF')
        assert.equal(p('machine_clean_reminder'), 'ON')
        assert.equal(p('clean_indicator_light'), 'ON')
    })

    test('the door bit (flags1 0x02) toggles the door sensor', () => {
        const { ha, thinq } = create()
        inject(thinq, READY_DOOR_OPEN)
        assert.equal(ha.getProperty('dev', 'door', 'state'), 'ON')
    })

    test('extra dry, high temp, dual zone and half load decode on one record', () => {
        const { ha, thinq } = create()
        inject(thinq, READY_ALL_OPTIONS)
        assert.equal(ha.getProperty('dev', 'extra_dry', 'state'), 'ON')
        assert.equal(ha.getProperty('dev', 'high_temp', 'state'), 'ON')
        assert.equal(ha.getProperty('dev', 'dual_zone', 'state'), 'ON')
        assert.equal(ha.getProperty('dev', 'half_load', 'state'), 'Upper')
        assert.equal(ha.getProperty('dev', 'energy_saver', 'state'), 'ON')
    })

    test('half load is 3-state: 0x20 reads Lower, 0x40 reads Upper, neither reads Off', () => {
        const { ha, thinq } = create()
        inject(thinq, READY_HALF_LOWER)
        assert.equal(ha.getProperty('dev', 'half_load', 'state'), 'Lower')
        inject(thinq, READY_HALF_UPPER)
        assert.equal(ha.getProperty('dev', 'half_load', 'state'), 'Upper')
        inject(thinq, READY_NORMAL) // Energy Saver only, no half bit
        assert.equal(ha.getProperty('dev', 'half_load', 'state'), 'Off')
    })

    test('the Control Lock key is the child-lock bit (flags1 0x01)', () => {
        const { ha, thinq } = create()
        inject(thinq, READY_LOCKED)
        assert.equal(ha.getProperty('dev', 'child_lock', 'state'), 'OFF') // locked
    })

    test('course 0x03 is Delicate, and switching courses clears the options byte', () => {
        const { ha, thinq } = create()
        inject(thinq, READY_DELICATE)
        assert.equal(ha.getProperty('dev', 'course', 'state'), 'Delicate')
        assert.equal(ha.getProperty('dev', 'energy_saver', 'state'), 'OFF')
    })

    test('off publishes Off with no course, but keeps the persistent flags', () => {
        const { ha, thinq } = create()
        inject(thinq, OFF)
        assert.equal(ha.getProperty('dev', 'status', 'state'), 'Off')
        assert.equal(ha.getProperty('dev', 'course', 'state'), 'Off')
        assert.equal(ha.getProperty('dev', 'energy_saver', 'state'), 'OFF')
        assert.equal(ha.getProperty('dev', 'rinse_refill', 'state'), 'ON')
        assert.equal(ha.getProperty('dev', 'door', 'state'), 'OFF')
    })

    test('the 0xEC push uses the second record as the current one', () => {
        const { ha, thinq } = create()
        inject(thinq, EC_DOOR_OPEN)
        assert.equal(ha.getProperty('dev', 'door', 'state'), 'ON')
        assert.equal(ha.getProperty('dev', 'course', 'state'), 'Normal')
    })

    test('0xD8 publishes the tub-clean counter', () => {
        const { ha, thinq } = create()
        inject(thinq, buf('32 D8 38'))
        assert.equal(ha.getProperty('dev', 'tub_clean_counter', 'state'), 0x38)
    })

    describe('settings writes', () => {
        test('a write sends the F0 26 snapshot of the known settings', () => {
            const { thinq, dev } = create()
            inject(thinq, READY_NORMAL) // arms the write path: rinse 2, softening 0, MC + light on
            dev.setProperty('rinse_level', '4')
            // F0 26 <rinse=4> <softening=0> <flags=0x11 (MC reminder | clean light)>
            assert.equal(thinq.outbox[0].subarray(2, 7).toString('hex'), 'f026040011')
        })

        test('turning the chime on sets the 0x04 flag in the snapshot', () => {
            const { thinq, dev } = create()
            inject(thinq, READY_NORMAL)
            dev.setProperty('chime_sound', 'ON')
            // F0 26 <rinse=2> <softening=0> <flags=0x15 (MC | chime | light)>
            assert.equal(thinq.outbox[0].subarray(2, 7).toString('hex'), 'f026020015')
        })

        test('a write before the first status record is refused', () => {
            const { thinq, dev } = create()
            dev.setProperty('rinse_level', '4')
            assert.equal(thinq.outbox.length, 0)
        })

        test('out-of-range levels are refused', () => {
            const { thinq, dev } = create()
            inject(thinq, READY_NORMAL)
            dev.setProperty('rinse_level', '5')
            dev.setProperty('softening_level', '-1')
            assert.equal(thinq.outbox.length, 0)
        })
    })
})
