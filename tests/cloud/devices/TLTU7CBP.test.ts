import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/TLTU7CBP'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'TLTU7CBP', modelName: 'TLTU7CBP', swVersion: '2.11.205' }

// Every frame below was captured from a TLTU7CBP in bridge mode: long 0xFF framing around a 0xEC
// envelope that carries a 29-byte previous record followed by the 29-byte current one.

const OFF = buf(
    'AAFF200A004C00CB80000100EC003A000001003800380100030304000000004000000000000000006400000000000000380038010003030400000000400000000001000000640000002919BB',
)
const ON_IDLE = buf(
    'AAFF200A004C00CB85000100EC003A0000000038003801000303040000000040000000000100000064000000000001003800380000000000000000000080000000000000006400000005A5BB',
)
const ARMED = buf(
    'AAFF200A004C00CB90000100EC003A00000100380038010003030400000000400001000000000000640000000000010038003801000303040000000044000100000000000064000000B33BBB',
)
const APP_STARTED = buf(
    'AAFF200A004C00CBA5000100EC003A000001003800380100030304000000004400010000000000006400000000000300390039040001010100000000040001000001000000640000001414BB',
)
const APP_PAUSED = buf(
    'AAFF200A004C00CBAC000100EC003A000003003900390400010101000000000400010000010000006400000000000200390039040001010100000000040001000003000000640000002151BB',
)
const SOAK = buf(
    'AAFF200A004C00CBD0000100EC003A0000010038003801000303040000000040000000000000000064000000000001011A042A010003030400000000402000000000000000640100003039BB',
)
const STAIN_CARE = buf(
    'AAFF200A004C00CBD4000100EC003A000001011A042A0100030304000000004020000000000000006401000000000101230433010003030302000000000800000000000000640000008B5CBB',
)
const SPEED_WASH = buf(
    'AAFF200A004C00CBD7000100EC003A0000010123043301000303030200000000080000000000000064000000000001001C001C07000103040000000040000000000000000064000000FE12BB',
)
const RINSE_SPIN = buf(
    'AAFF200A004C00CBDA000100EC003A000001001C001C0700010304000000004000000000000000006400000000000100210021110000030100000000000000000000000000640000008498BB',
)
const WATER_PLUS = buf(
    'AAFF200A004C00CBE8000100EC003A0000010038003801000303040000000040000000000000000064000000000001003B003B19000302040000000000020000000000000064000000B6E6BB',
)
const DELAY_WASH = buf(
    'AAFF200A004C00CBEC000100EC003A000001003B003B19000302040000000000020000000000000064000000000001003B003B19000302040000010000020000000000000064000000CE63BB',
)
const WASHING = buf(
    'AAFF200A004C00CC5E000100EC003A000005001C001C01000303010000000044040000000300000064000001000005001B001C01000303010000000044040000000300000064000001C399BB',
)
const RINSING = buf(
    'AAFF200A004C00CD8D000100EC003A000005000C001C01000303010000000044000000000200000064000027000006000C001C01000003010000000044000000000500000064000027921ABB',
)
const SPINNING = buf(
    'AAFF200A004C00CDEE000100EC003A0000060004001C0100000301000000004400000000050000006400002C0000070004001C0100000300000000004400000000060000006400002CBAC6BB',
)
const END = buf(
    'AAFF200A004C00CE4F000100EC003A0000070001001C010000030000000000440000000006000000640000370000080001001C0100000300000000004400000002070000006400003771E4BB',
)
const SPIN_ONLY = buf(
    'AAFF200A004C00CE91000100EC003A000001003800380100030304000000004000000000000000006400000000000100100010120000030000000000000000000000000000640000002B3BBB',
)
const COLD_WASH = buf(
    'AAFF200A004C00CE98000100EC003A0000010038003801000303040000000040000000000000000064000000000001011A042A010003030200000000200000000000000000640000005AF3BB',
)
const CHILD_LOCK = buf(
    'AAFF200A004C00CE9C000100EC003A000001011A042A01000303020000000020000000000000000064000000000001011A042A010003030200000000210000000000000000640000003425BB',
)
const HEAVY_DUTY = buf(
    'AAFF200A004C00A902000100EC003A000001003800380100030304000000004000000000000000006400000000000101200430020005030400000000000000000000000000640000009592BB',
)
const DOWNLOADED = buf(
    'AAFF200A004C00A90A000100EC003A000001010304130500010104000000000000000000000000006400000000000100380038010001020400000000400000000000640000640000009EEFBB',
)
const EXTRA_RINSE = buf(
    'AAFF200A004C00A925000100EC003A000001003800380100030304000000004000000000000000006400000000000101130423190003020402000000000100000000000000640000006057BB',
)
const OFF_AFTER_TUB_CLEAN = buf(
    'AAFF200A004C00CEAF000100EC003A000001010804180C000103050000000000000000000000000064000000000000010804180C0001030500000000000000000001000000640000006E99BB',
)
const PANEL_PAUSED = buf(
    'AAFF200A004C00CC92000100EC003A0000050018001C010003030100000000440400000003000000640000010000020018001C01000303010000000044040000000500000064000001C014BB',
)
const SMART_STARTED = buf(
    'AAFF200A004C00D70B000100EC003A000001003800380100030304000000004400010000000000006400000400000300380038010001020400000000440001000001640000640000049063BB',
)
const SMART_PAUSED = buf(
    'AAFF200A004C00D712000100EC003A00000300380038010001020400000000440001000001640000640000000000020038003801000102040000000044000100000364000064000000C382BB',
)
const HEAVY_DUTY_WASHING = buf(
    'AAFF200A004C00D668000100EC003A000003012004300200050304000000000400000000010000006400000100000501160426020005030400000000040400000003000000640000015E33BB',
)
const DELAY_ARMED = buf(
    'AAFF200A004C00F18D000100EC003A000001013105051900030204020001000021010000000000006401000000000101310505190003020402000100042101000000000000640100002BC0BB',
)
const DELAY_PAUSED = buf(
    'AAFF200A004C00F198000100EC003A00000902080828190003020404000100042101000001000000640100000000020208082819000302040400010004210100000900000064010000C41ABB',
)
const OVER_TWO_HOURS = buf(
    'AAFF200A004C00F1F2000100EC003A0000010137050B020005030402000000000100000000000000640000000000010219083902000503040200000000210000000000000064010000F93CBB',
)
const NEARLY_THREE_HOURS = buf(
    'AAFF200A004C00F206000100EC003A000001021908390200030304020000000021000000000000006401000000000102310915020003030404000000002100000000000000640100001A74BB',
)
const TWO_EXTRA_RINSES_ARMED = buf(
    'AAFF200A004C00F2CE000100EC003A000001023109150200050304040001000021010000000000006401000000000102310915020005030404000100042101000000000000640100008804BB',
)

const DELAYED = buf(
    'AAFF200A004C00F2E2000100EC003A00000902020822020005030400000100042101000001000000640100000000090202082202000503040000010004210100000100000064010001E400BB',
)
const OFF_AFTER_DELAY_WASH = buf(
    'AAFF200A004C00F2EC000100EC003A000002020208220200050304000001000421010000090000006401000100000002020822020005030400000100002100000002000000640100018E24BB',
)

function setup() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function decode(...input: Buffer[]) {
    const { ha, thinq } = setup()
    for (const f of input) thinq.emit('data', f)
    return ha.devices[DEVICE_ID].properties
}

function sentAfter(frame: Buffer, prop: string) {
    const { thinq, dev } = setup()
    thinq.emit('data', frame)
    thinq.outbox.length = 0
    dev.setProperty(prop, 'PRESS')
    return thinq.outbox.map((b) => b.toString('hex').toUpperCase())
}

describe('TLTU7CBP', () => {
    test('initial time estimate under an hour', () => {
        assert.equal(decode(ARMED).initial_time, 56)
        assert.equal(decode(WASHING).initial_time, 28)
    })

    test('initial time estimate over an hour', () => {
        assert.equal(decode(COLD_WASH).initial_time, 86) // 04 2A, panel 1:26
        assert.equal(decode(HEAVY_DUTY).initial_time, 92) // 04 30, panel 1:32
        assert.equal(decode(HEAVY_DUTY_WASHING).initial_time, 82) // 04 26, panel 1:22
    })

    test('initial time estimate over two hours', () => {
        const p = decode(OVER_TWO_HOURS)
        assert.equal(p.remaining_time, 145) // panel 2:25
        assert.equal(p.initial_time, 145) // 08 39
        assert.equal(decode(NEARLY_THREE_HOURS).initial_time, 169) // 09 15, panel 2:49
    })

    test('no initial time estimate while off or with no course selected', () => {
        assert.equal(decode(OFF).initial_time, 0)
        assert.equal(decode(ON_IDLE).initial_time, 0)
    })

    test('idle on Normal', () => {
        const p = decode(ARMED)
        assert.equal(p.power, 'ON')
        assert.equal(p.status, 'Standby')
        assert.equal(p.course, 'Normal')
        assert.equal(p.soil, 'Normal')
        assert.equal(p.spin, 'High')
        assert.equal(p.temp, 'Warm')
        assert.equal(p.remaining_time, 56)
        assert.equal(p.turbo_wash, 'ON')
        assert.equal(p.remote_start, 'ON')
        assert.equal(p.door_lock, 'OFF') // lock device_class: OFF is locked
    })

    test('powered off and powered on without a selection', () => {
        const off = decode(OFF)
        assert.equal(off.power, 'OFF')
        assert.equal(off.status, 'Off')
        assert.equal(off.remaining_time, 0)
        const on = decode(ON_IDLE)
        assert.equal(on.status, 'Standby')
        assert.equal(on.course, 'Not selected')
    })

    test('powered off reports no selection, though the record keeps the last one', () => {
        const p = decode(OFF_AFTER_TUB_CLEAN)
        assert.equal(p.status, 'Off')
        assert.equal(p.course, 'Not selected')
        assert.equal(p.soil, 'Not selected')
        assert.equal(p.temp, 'Not selected')
        assert.equal(p.delay_wash, 0)
        assert.equal(p.downloaded_course, 'Small Load')
    })

    test('powered off reports no delay, though the record keeps the last one', () => {
        const p = decode(OFF_AFTER_DELAY_WASH)
        assert.equal(p.status, 'Off')
        assert.equal(p.delay_wash, 0)
    })

    test('a cycle walks through its phases', () => {
        assert.equal(decode(APP_STARTED).status, 'Detecting')
        assert.equal(decode(APP_PAUSED).status, 'Paused')
        const washing = decode(WASHING)
        assert.equal(washing.status, 'Washing')
        assert.equal(washing.remaining_time, 27)
        assert.equal(decode(RINSING).status, 'Rinsing')
        assert.equal(decode(SPINNING).status, 'Spinning')
        assert.equal(decode(END).status, 'End')
        assert.equal(decode(DELAYED).status, 'Delayed')
    })

    test('courses', () => {
        assert.equal(decode(HEAVY_DUTY).course, 'Heavy Duty')
        assert.equal(decode(SPEED_WASH).course, 'Speed Wash')
        assert.equal(decode(RINSE_SPIN).course, 'Rinse+Spin')
        assert.equal(decode(SPIN_ONLY).course, 'Spin Only')
        assert.equal(decode(DOWNLOADED).smart_course, 'Small Load')
        assert.equal(decode(DOWNLOADED).downloaded_course, 'Small Load')
    })

    test('options', () => {
        assert.equal(decode(SOAK).soak, 'ON')
        assert.equal(decode(STAIN_CARE).stain_care, 'ON')
        assert.equal(decode(WATER_PLUS).water_plus, 'ON')
        assert.equal(decode(EXTRA_RINSE).extra_rinse, 'ON')
        assert.equal(decode(DELAY_WASH).delay_wash, 60)
        assert.equal(decode(CHILD_LOCK).child_lock, 'ON')
    })

    test('Cold Wash replaces Turbo Wash', () => {
        const cold = decode(COLD_WASH)
        assert.equal(cold.cold_wash, 'ON')
        assert.equal(cold.turbo_wash, 'OFF')
        assert.equal(decode(ARMED).cold_wash, 'OFF')
    })

    test('pause and power off send the packets the LG app sends', () => {
        assert.deepEqual(sentAfter(APP_STARTED, 'pause'), ['AA09F02404010099BB'])
        assert.deepEqual(sentAfter(APP_PAUSED, 'power_off'), ['AA09F0240101009CBB'])
    })

    test('resume sends the packet the LG app sends', () => {
        assert.deepEqual(sentAfter(APP_PAUSED, 'start'), ['AA15F02604010101000000000000000000000188BB'])
    })

    test('start and resume do nothing unless Remote Start is armed', () => {
        assert.deepEqual(sentAfter(HEAVY_DUTY, 'start'), [])
        assert.deepEqual(sentAfter(PANEL_PAUSED, 'start'), [])
    })

    test('pause and power off work without Remote Start', () => {
        assert.deepEqual(sentAfter(PANEL_PAUSED, 'pause'), ['AA09F02404010099BB'])
        assert.deepEqual(sentAfter(PANEL_PAUSED, 'power_off'), ['AA09F0240101009CBB'])
    })

    test('start and resume carry the active smart course, as the LG app does', () => {
        assert.deepEqual(sentAfter(SMART_STARTED, 'start'), ['AA15F026010102040000000000000064400003D1BB'])
        assert.deepEqual(sentAfter(SMART_PAUSED, 'start'), ['AA15F026010102040000000000000064400001D7BB'])
    })

    test('start sends the current settings without the door lock bit', () => {
        const [sent] = sentAfter(ARMED, 'start')
        assert.equal(sent.slice(4, -4), 'F0260103030400' + '00000000000000' + '40' + '00' + '03')
    })

    // The inner command, without the AA, length, checksum and BB framing
    test('start carries the soak and delay settings', () => {
        const [sent] = sentAfter(DELAY_ARMED, 'start')
        assert.equal(sent.slice(4, -4), 'F026190302040100000001010000002103')
    })

    // The record holds 4 here. The LG app sends that as is, and the appliance then drops both rinses
    test('start sends the rinse count, which the record holds doubled', () => {
        const [sent] = sentAfter(TWO_EXTRA_RINSES_ARMED, 'start')
        assert.equal(sent.slice(4, -4), 'F026020503040200000001010000002103')
    })

    test('resuming a delayed start leaves the delay alone, as the LG app does', () => {
        assert.deepEqual(sentAfter(DELAY_PAUSED, 'start'), ['AA15F026190302040400000001FFFF0000210149BB'])
    })
})
