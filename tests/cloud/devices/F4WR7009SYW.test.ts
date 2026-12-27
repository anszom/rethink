import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/Y_V8_Y___W.B_2QEUK'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'Y_V8_Y___W.B_2QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '2.11.207' }

// Captured from an F4WR7009SYW during Allergy Care at 60 °C and 800 rpm.
const DETECTING = buf(
    'AAFF200A0039002756000100EB0027000004022802282D0003050601000000804220000101002B006400000000000000000000000000DE62BB',
)
const WASHING = buf(
    'AAFF200A003900275F000100EB0027000006021C021C2D0003050601000000804200000104002B006400000000000000000000000000DE49BB',
)
const RINSING = buf(
    'AAFF200A0039003211000100EB00270000070036021C2D0003050001000000004200000606002B00640000000005EB000000000000007037BB',
)
const SPINNING = buf(
    'AAFF200A00390035DC000100EB0027000008000A021C2D0000050000000000004200000607002B0064000003000635000000000000005DC4BB',
)
const POSSIBLE_CYCLE_SUMMARY = buf(
    'AAFF200A003900368300010AE20027000004022802282D0003050601000000800220000601002B006400000000064100000000000000F154BB',
)
const END_LOCKED = buf(
    'AAFF200A0039003685000100EB002700000A0000021C2D0000000000000000004000000608002B0064000003000641000000000000006885BB',
)
const END_UNLOCKED = buf(
    'AAFF200A0039003686000100EB002700000A0000021C2D0000000000000000000000000608002B00640000030006410000000000000054F5BB',
)
const FACTORY_DOWNLOAD_SELECTED = buf(
    'AAFF200A006000264E000100EC004E000001022602262D0003020601000000800000000400002B006400000500000000000000000000000001001300130E00030A0001000000000000000100642B0064000001000000000000000000006CC1BB',
)
const FACTORY_DOWNLOAD_STORED = buf(
    'AAFF200A003900262E000100EB002700000103050305040003010401000000000000000200002B00640000020000000000000000000086B8BB',
)

const DOWNLOAD_WRITES = [
    ['Small Load', 'AA18F02503150C03020201000000000100004900000018BB'],
    ['Drain', 'AA18F025031517000100000000000000000079000000D5BB'],
    ['Sleeve Hems and Collars', 'AA18F02503150103070601000000004000006B000000F9BB'],
    ['Baby Care', 'AA18F025031501030706020000000050000047000000CCBB'],
    ['Small Load (30 °C)', 'AA18F02503150C0302030100000000010000490000001BBB'],
] as const

describe('LG F4WR7009SYW', () => {
    test('decodes Allergy Care through the final door unlock', () => {
        const ha = new MockHAConnection()
        const thinq = new MockThinq2Device(DEVICE_ID, META)
        new DUT(ha.asConnection(), thinq, META)
        const props = ha.devices[DEVICE_ID].properties

        thinq.emit('data', DETECTING)
        assert.equal(props.status, 'Detecting')
        assert.equal(props.remaining_time, 160)
        assert.equal(props.temp, '60 °C')
        assert.equal(props.spin, '800 rpm')
        assert.equal(props.door_lock, 'OFF')

        thinq.emit('data', WASHING)
        assert.equal(props.status, 'Washing')
        assert.equal(props.remaining_time, 148)
        assert.equal(props.initial_time, 148)

        thinq.emit('data', RINSING)
        assert.equal(props.status, 'Rinsing')
        assert.equal(props.remaining_time, 54)
        assert.equal(props.energy, 1515)
        assert.equal(props.door_lock, 'OFF')

        thinq.emit('data', SPINNING)
        assert.equal(props.status, 'Spinning')
        assert.equal(props.remaining_time, 10)
        assert.equal(props.energy, 1589)

        thinq.emit('data', POSSIBLE_CYCLE_SUMMARY)
        assert.equal(props.status, 'Spinning')
        assert.equal(props.energy, 1589)

        thinq.emit('data', END_LOCKED)
        assert.equal(props.status, 'End')
        assert.equal(props.remaining_time, 0)
        assert.equal(props.energy, 1601)
        assert.equal(props.door_lock, 'OFF')

        thinq.emit('data', END_UNLOCKED)
        assert.equal(props.status, 'End')
        assert.equal(props.energy, 1601)
        assert.equal(props.door_lock, 'ON')
    })

    test('identifies the factory Rinse + Spin preset when Download is selected', () => {
        const ha = new MockHAConnection()
        const thinq = new MockThinq2Device(DEVICE_ID, META)
        new DUT(ha.asConnection(), thinq, META)
        thinq.emit('data', FACTORY_DOWNLOAD_SELECTED)
        const props = ha.devices[DEVICE_ID].properties

        assert.equal(props.status, 'Standby')
        assert.equal(props.course, 'Rinse + Spin')
        assert.equal(props.smart_course, 'Rinse + Spin')
        assert.equal(props.temp, 'Not selected')
        assert.equal(props.spin, '1400 rpm')
    })

    test('retains the stored preset name while a different course is selected', () => {
        const ha = new MockHAConnection()
        const thinq = new MockThinq2Device(DEVICE_ID, META)
        new DUT(ha.asConnection(), thinq, META)
        thinq.emit('data', FACTORY_DOWNLOAD_STORED)
        const props = ha.devices[DEVICE_ID].properties

        assert.equal(props.course, 'Eco 40-60')
        assert.equal(props.smart_course, 'None')
        assert.equal(props.stored_downloaded_course, 'Rinse + Spin')
    })

    test('stages a preset and sends the captured slot-write frame only on download', () => {
        const ha = new MockHAConnection()
        const thinq = new MockThinq2Device(DEVICE_ID, META)
        const dev = new DUT(ha.asConnection(), thinq, META)

        for (const [name, packet] of DOWNLOAD_WRITES) {
            const before = thinq.outbox.length
            dev.setProperty('set_download_preset', name)
            assert.equal(ha.devices[DEVICE_ID].properties.set_download_preset, name)
            assert.equal(thinq.outbox.length, before)
            dev.setProperty('download_preset', '')
            assert.equal(thinq.outbox.length, before + 1)
            assert.deepEqual(thinq.outbox[before], buf(packet))
        }
    })
})
