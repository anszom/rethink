import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F_V__F___W.B_2QEUK'
import AABBDevice from '@/cloud/devices/aabb_device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'F_V__F___W.B_2QEUK'
const META: Metadata = { modelId: MODEL_ID, modelName: 'F2DV9S8H2E', swVersion: '2.10.123' }

// Real 32-byte (00 1F) status packets captured live from an LG F2DV9S8H2E washer/dryer combo.
const SAMPLE_STANDBY_EB = buf('AA2620EB001F0100000000000000000000000000000000000000001D006400000000000029BB')
const SAMPLE_DRY_ONLY = buf(
    'AA4620EC001F01000E000E0C0003020201000000010000000000001D0064000001000000001F0101000100180000000000020000000000000600001D0064000000000000C7BB',
)
const SAMPLE_WASH_DRY = buf(
    'AA4620EC001F0101000100180000000000020000000000000600001D0064000000000000001F0104380438130003090401020000000000000400001D006400000400000053BB',
)
const SAMPLE_ALLERGY_CARE = buf(
    'AA4620EC001F01001500150E0003090001000000000000000100641D0064000001000000001F01023302332D0003090601000000800000000400001D006400000500000049BB',
)
const SAMPLE_CHILD_LOCK_ON = buf(
    'AA4620EC001F0102080208010003010401000000000001000200001D0064000004000000001F0102080208010003010401000000008001000200001D00640000040000005DBB',
)
const SAMPLE_DELAY_5H = buf(
    'AA4620EC001F01002E002E200003050201000400000000000100001D0064000003000000001F01002E002E200003050201000500000000000100001D006400000300000008BB',
)

// Full live TurboWash 39 cycle (40 C, 1200 rpm, 39 min, finishing at 353 Wh).
const SAMPLE_WASHING_165WH = buf(
    'AA4620EC001F06001E0027310003090401000000014200000101001D00640000010000A5001F06001E0027310003090401000000014200000101001D00640000010000A678BB',
)
const SAMPLE_RINSING_324WH = buf(
    'AA4620EC001F0700140027310003090001000000014200000106001D0064000001000144001F0700140027310003090001000000014200000106001D006400000100014508BB',
)
const SAMPLE_SPINNING_349WH = buf(
    'AA4620EC001F0800020027310000090000000000004200000107001D006400000100015D001F0800010027310000090000000000004200000107001D006400000100015D36BB',
)
const SAMPLE_END_LOCKED = buf(
    'AA4620EC001F0800010027310000090000000000004200000107001D0064000001000161001F0A00000027310000000000000000004000000108001D006400000100016134BB',
)
const SAMPLE_END_UNLOCKED = buf(
    'AA4620EC001F0A00000027310000000000000000004000000108001D0064000001000161001F0A00000027310000000000000000000000000108001D00640000010001614DBB',
)

// Captured live after downloading SmartCourses from the LG app via bridge mode.
const SAMPLE_SCHOOL_UNIFORM_DOWNLOADED = buf(
    'AA4620EC001F0103070307010003090401000000004201000300001E0064000004000004001F01021C021C020003070401000000006201000200351E003500000300000426BB',
)
const SAMPLE_RINSE_SPIN_DOWNLOADED = buf(
    'AA4620EC001F01021C021C020003070401000000006201000200351E0035000003000004001F01001500150E0003090001000000004200000100641E0064000001000004A5BB',
)

// Serial / hardware info frame (type 0x31), which expects an ACK packet from the cloud.
const SAMPLE_INFO_31 = buf(
    'AA37203102015341413432363337333034011A0FAC0000400000000000025341413431383337363235000009390000400000000000EFBB',
)

// Exact outgoing wire frames captured via bridge mode.
const WRITE_INIT = 'AA0EF0ED1121010000001800B5BB'
const WRITE_DOWNLOAD_SCHOOL_UNIFORM = 'AA18F02503150203070401000000000022003500000002BB'
const WRITE_DOWNLOAD_RINSE_SPIN = 'AA18F02503150E03FF0001000000000002006400000033BB'
const WRITE_START_TURBOWASH = 'AA16F0263103FF0401000000000103000000000047BB'

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('config publishes existing and programmable components without reserving "None"', () => {
        const { ha } = makeDevice()
        const cfg = ha.devices[DEVICE_ID].config
        assert.ok(cfg, 'config published')
        const components = cfg!.components as Record<string, Record<string, unknown>>

        for (const name of [
            'power',
            'start',
            'pause',
            'status',
            'error',
            'error_message',
            'course',
            'temp',
            'spin',
            'drying_mode',
            'cycles',
            'remote_start',
            'door_lock',
            'energy',
            'initial_time',
            'remaining_time',
            'child_lock',
            'wrinkle_care',
            'reserve_time',
            'soil',
            'rinse',
            'turbowash',
            'steam',
            'ai_dd',
            'smart_course',
            'downloaded_program',
            'set_course',
            'set_temp',
            'set_spin',
            'set_rinse',
            'set_soil',
            'set_drying_mode',
            'set_delay_end',
            'set_wrinkle_care',
            'run_programme',
        ]) {
            assert.ok(components[name], `missing component ${name}`)
        }

        for (const [name, component] of Object.entries(components)) {
            const options = component.options as string[] | undefined
            if (options) {
                assert.ok(!options.includes('None'), `${name} offers "None", which HA treats as unknown`)
            }
        }
    })

    test('bare 32-byte 0xeb standby packet leaves all selects in valid HA options', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_STANDBY_EB)
        const props = ha.devices[DEVICE_ID].properties
        assert.equal(props.power, 'ON')
        assert.equal(props.status, 'Standby')
        assert.equal(props.cycles, 29)
        assert.equal(props.error, 'OFF')
        assert.equal(props.error_message, 'OK')
        assert.equal(props.door_lock, 'ON')
        assert.equal(props.remote_start, 'OFF')
        assert.equal(props.child_lock, 'ON')
        assert.equal(props.wrinkle_care, 'OFF')
        assert.equal(props.drying_mode, 'Off')
        assert.equal(props.downloaded_program, 'Rinse + Spin')
        assert.equal(props.energy, 0)

        const cfg = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        for (const name of ['set_course', 'set_temp', 'set_spin', 'set_rinse', 'set_soil', 'set_drying_mode']) {
            const options = cfg[name].options as string[]
            assert.ok(options.includes(props[name] as string), `${name} published invalid option ${props[name]}`)
        }
    })

    test('decodes dial courses, drying mode, child lock, and delay end', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', SAMPLE_DRY_ONLY)
        let props = ha.devices[DEVICE_ID].properties
        assert.equal(props.course, 'Dry Only')
        assert.equal(props.drying_mode, 'Auto')
        assert.equal(props.temp, 'Not selected')
        assert.equal(props.spin, 'Not selected')
        assert.equal(props.initial_time, 60)

        thinq.emit('data', SAMPLE_WASH_DRY)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.course, 'Wash+Dry')
        assert.equal(props.drying_mode, 'Auto')
        assert.equal(props.temp, '40 °C')
        assert.equal(props.spin, '1200 rpm')
        assert.equal(props.initial_time, 4 * 60 + 56)

        thinq.emit('data', SAMPLE_ALLERGY_CARE)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.course, 'Allergy Care')
        assert.equal(props.temp, '60 °C')
        assert.equal(props.spin, '1200 rpm')
        assert.equal(props.steam, 'ON')
        assert.equal(props.drying_mode, 'Off')
        assert.equal(props.initial_time, 2 * 60 + 51)

        thinq.emit('data', SAMPLE_CHILD_LOCK_ON)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.door_lock, 'ON')
        assert.equal(props.child_lock, 'OFF')
        assert.equal(props.remote_start, 'OFF')

        thinq.emit('data', SAMPLE_DELAY_5H)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.reserve_time, 5 * 60)
        assert.equal(props.set_delay_end, 5)
    })

    test('decodes live TurboWash 39 cycle phases, energy, door lock, and remote start', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', SAMPLE_WASHING_165WH)
        let props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Washing')
        assert.equal(props.course, 'TurboWash 39')
        assert.equal(props.temp, '40 °C')
        assert.equal(props.spin, '1200 rpm')
        assert.equal(props.turbowash, 'ON')
        assert.equal(props.door_lock, 'OFF')
        assert.equal(props.remote_start, 'ON')
        assert.equal(props.energy, 166)
        assert.equal(props.remaining_time, 30)

        thinq.emit('data', SAMPLE_RINSING_324WH)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Rinsing')
        assert.equal(props.energy, 325)
        assert.equal(props.remaining_time, 20)

        thinq.emit('data', SAMPLE_SPINNING_349WH)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'Spinning')
        assert.equal(props.energy, 349)
        assert.equal(props.remaining_time, 1)

        thinq.emit('data', SAMPLE_END_LOCKED)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'End')
        assert.equal(props.energy, 353)
        assert.equal(props.remaining_time, 0)
        assert.equal(props.door_lock, 'OFF')
        assert.equal(props.remote_start, 'OFF')

        thinq.emit('data', SAMPLE_END_UNLOCKED)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.status, 'End')
        assert.equal(props.door_lock, 'ON')
    })

    test('decodes downloaded SmartCourse, wrinkle care, and AI DD', () => {
        const { ha, thinq } = makeDevice()

        thinq.emit('data', SAMPLE_SCHOOL_UNIFORM_DOWNLOADED)
        let props = ha.devices[DEVICE_ID].properties
        assert.equal(props.smart_course, 'School Uniform')
        assert.equal(props.downloaded_program, 'School Uniform')
        assert.equal(props.course, 'Easy Care')
        assert.equal(props.temp, '40 °C')
        assert.equal(props.spin, '1000 rpm')
        assert.equal(props.wrinkle_care, 'ON')
        assert.equal(props.set_wrinkle_care, 'ON')
        assert.equal(props.ai_dd, 'ON')
        assert.equal(props.remote_start, 'ON')

        thinq.emit('data', SAMPLE_RINSE_SPIN_DOWNLOADED)
        props = ha.devices[DEVICE_ID].properties
        assert.equal(props.smart_course, 'Rinse + Spin')
        assert.equal(props.downloaded_program, 'Rinse + Spin')
        assert.equal(props.course, 'Rinse + Spin')
        assert.equal(props.wrinkle_care, 'OFF')
        assert.equal(props.initial_time, 21)
    })

    test('autoAck acknowledges 0x31 info frames but not 0xeb/0xec status frames', () => {
        const { thinq } = makeDevice()
        thinq.resetRecorder()

        thinq.emit('data', SAMPLE_INFO_31)
        const acks = thinq.sent.filter((m) => m.cmd === 'ack').map((m) => m.data)
        assert.deepEqual(acks, [AABBDevice.frame(buf('F0003104')).toString('hex').toUpperCase()])
        assert.deepEqual(thinq.outbox, [])

        thinq.resetRecorder()
        thinq.emit('data', SAMPLE_STANDBY_EB)
        thinq.emit('data', SAMPLE_WASHING_165WH)
        assert.deepEqual(thinq.sent, [])
    })

    test('start() emits initial status query', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()
        dev.start()
        assert.deepEqual(thinq.outbox.map(hex), [WRITE_INIT])
    })

    test('downloaded_program select emits exact captured F0 25 SmartCourse payloads', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()

        dev.setProperty('downloaded_program', 'School Uniform')
        assert.equal(hex(thinq.outbox[0]), WRITE_DOWNLOAD_SCHOOL_UNIFORM)

        dev.setProperty('downloaded_program', 'Rinse + Spin')
        assert.equal(hex(thinq.outbox[1]), WRITE_DOWNLOAD_RINSE_SPIN)
    })

    test('programme builder reproduces captured LG app F0 26 start frame', () => {
        const { thinq, dev } = makeDevice()
        thinq.resetRecorder()

        dev.setProperty('set_course', 'TurboWash 39')
        dev.setProperty('set_soil', 'Normal')
        dev.setProperty('set_spin', 'Max')
        dev.setProperty('set_temp', '40 °C')
        dev.setProperty('set_rinse', 'Normal')
        dev.setProperty('set_turbowash', 'ON')
        dev.setProperty('run_programme', '')

        assert.equal(hex(thinq.outbox[thinq.outbox.length - 1]), WRITE_START_TURBOWASH)
    })

    test('programme builder applies drying mode, wrinkle care, and delay end, then clears pending overrides', () => {
        const { ha, thinq, dev } = makeDevice()
        thinq.emit('data', SAMPLE_RINSE_SPIN_DOWNLOADED)
        thinq.resetRecorder()

        dev.setProperty('set_drying_mode', 'Auto')
        dev.setProperty('set_wrinkle_care', 'ON')
        dev.setProperty('set_delay_end', '5')
        assert.equal(ha.devices[DEVICE_ID].properties.set_drying_mode, 'Auto')
        assert.equal(ha.devices[DEVICE_ID].properties.set_wrinkle_care, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.set_delay_end, 5)

        dev.setProperty('run_programme', '')
        const sent = Buffer.from(hex(thinq.outbox[thinq.outbox.length - 1]), 'hex')
        const inner = sent.subarray(2, sent.length - 2)
        assert.equal(inner[7], 0x02, 'drying mode Auto')
        assert.equal(inner[8], 5, 'delay end 5h')
        assert.equal(inner[12], 0x23, 'initialBit | remoteStart | wrinkleCare')
        assert.equal(inner[14], 0x64, 'preserves active downloaded smart course when set_course is untouched')

        // Pending subclass choices clear once run_programme fires.
        assert.equal(ha.devices[DEVICE_ID].properties.set_drying_mode, 'Off')
        assert.equal(ha.devices[DEVICE_ID].properties.set_wrinkle_care, 'OFF')
    })
})
