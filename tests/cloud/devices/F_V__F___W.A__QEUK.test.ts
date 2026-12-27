import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F_V__F___W.A__QEUK'
import AABBDevice from '@/cloud/devices/aabb_device'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const META: Metadata = { modelId: 'F_V__F___W.A__QEUK', modelName: 'FV1450H2K', swVersion: '2.10.71' }

// Real 0x20 0xEC / 30-byte records captured from an LG Vivace 550 / Slim(460) WD
const REC_COTTON_BASE = buf('001C01030A030A0100030A0401000000000001000301000F007A00000400')
const REC_RINSE_PLUS = buf('001C01031703170100030A0402000000000001000301000F007A00000500')
const REC_WRINKLE_CARE = buf('001C01032903290100030A0401000000002001000301000F007A00000400')
const REC_STEAM_60C = buf('001C01030203020100030A0601000000800001000401000F007A00000400')
const REC_TURBOWASH = buf('001C01020F020F010003070601000000010001000301000F007A00000400')
const REC_DELAY_10H = buf('001C0102260226010003070601000A00000001000401000F007A00000400')
const REC_PREWASH = buf('001C01031B031B0100030A0401000000400001000301000F007A00000500')
const REC_DRY_IRON = buf('001C01041B041B0100030A04010A0000000001000301000F007A00000400')
const REC_DRY_OFF_01 = buf('001C01030A030A0100030A0401010000000001000301000F007A00000400')
const REC_ECO_HYBRID = buf('001C01060506050100030A0401020000080001000401000F007A00000400')
const REC_CHILD_LOCK = buf('001C01050D050D0100030A0401020000008001000401000F007A00000400')
const REC_DOWNLOAD_SPIN = buf('001C01001000101700000A00000000000000000001017A0F007A00000000')
const REC_COTTON_PLUS = buf('001C01050605060400030A0601000000000000000201000F007A00000200')
const REC_COOLDOWN = buf('001C0B0000041318000000000002000000400000060B000E007A00000000')

const FRAME_WASH_TO_RINSE = buf(
    'AA4220EC001C0600190137010003070401000000014221000606000D007A00000100001C0700180137010003070001000000014201000607000D007A000001009EBB',
)
const FRAME_RINSE_TO_SPIN = buf(
    'AA4220EC001C07000C0137010003070001000000014201000607000D007A00000100001C08000B0137010000070000000000004201000608000D007A00000100D9BB',
)
const FRAME_DRY_ACTIVE = buf(
    'AA4220EC001C0400370037180000000000020000004200000104000E007A00000000001C0904130413180000000000020000004200000109000E007A00000000E5BB',
)
const FRAME_REMOTE_START_LOCK = buf(
    'AA4220EC001C01030A030A0100030A0401000000000201000301000F007A00000400001C01030A030A0100030A0401000000004201000301000F007A00000400A1BB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function bare(record: Buffer) {
    return AABBDevice.frame(Buffer.concat([Buffer.from([0x20, 0xeb]), record]))
}

function enveloped(record: Buffer) {
    const header = Buffer.from([0x20, 0x0a, 0, 0, 0, 0, 1, 0, 0, 0, 0xeb, 0, record.length])
    return AABBDevice.frame(Buffer.concat([header, record]))
}

describe('F_V__F___W.A__QEUK', () => {
    test('drops unsupported energy entity from inherited B__QEUK discovery config', () => {
        const { ha } = makeDevice()
        assert.equal(ha.devices[DEVICE_ID].config!.components.energy, undefined)
    })

    test('decodes standby baseline and all panel option toggles', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', bare(REC_COTTON_BASE))
        assert.deepEqual(ha.devices[DEVICE_ID].properties, {
            power: 'ON',
            error_message: 'OK',
            error: 'OFF',
            status: 'Standby',
            course: 'Cotton',
            smart_course: 'None',
            downloaded_program: 'Spin',
            soil: 'Normal',
            spin: '1400 rpm',
            temp: '40 °C',
            rinse: 'Normal',
            drying_mode: 'Off',
            turbowash: 'OFF',
            eco_hybrid: 'OFF',
            prewash: 'OFF',
            steam: 'OFF',
            wrinkle_care: 'OFF',
            ai_dd: 'ON',
            cycles: 15,
            remote_start: 'OFF',
            door_lock: 'ON',
            child_lock: 'ON',
            initial_time: 190,
            remaining_time: 190,
            reserve_time: 0,
        })

        thinq.emit('data', bare(REC_RINSE_PLUS))
        assert.equal(ha.devices[DEVICE_ID].properties.rinse, 'Rinse+')

        thinq.emit('data', bare(REC_WRINKLE_CARE))
        assert.equal(ha.devices[DEVICE_ID].properties.wrinkle_care, 'ON')

        thinq.emit('data', bare(REC_STEAM_60C))
        assert.equal(ha.devices[DEVICE_ID].properties.steam, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.temp, '60 °C')

        thinq.emit('data', bare(REC_TURBOWASH))
        assert.equal(ha.devices[DEVICE_ID].properties.turbowash, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.steam, 'OFF')

        thinq.emit('data', bare(REC_DELAY_10H))
        assert.equal(ha.devices[DEVICE_ID].properties.reserve_time, 600)

        thinq.emit('data', bare(REC_PREWASH))
        assert.equal(ha.devices[DEVICE_ID].properties.prewash, 'ON')

        thinq.emit('data', bare(REC_DRY_IRON))
        assert.equal(ha.devices[DEVICE_ID].properties.drying_mode, 'Iron')

        thinq.emit('data', bare(REC_DRY_OFF_01))
        assert.equal(ha.devices[DEVICE_ID].properties.drying_mode, 'Off')

        thinq.emit('data', bare(REC_ECO_HYBRID))
        assert.equal(ha.devices[DEVICE_ID].properties.eco_hybrid, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.drying_mode, 'Auto')

        thinq.emit('data', bare(REC_CHILD_LOCK))
        assert.equal(ha.devices[DEVICE_ID].properties.child_lock, 'OFF')
        assert.equal(ha.devices[DEVICE_ID].properties.eco_hybrid, 'OFF')
    })

    test('distinguishes active smart_course [22] from persistent downloaded_program [25]', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', bare(REC_DOWNLOAD_SPIN))
        assert.equal(ha.devices[DEVICE_ID].properties.course, 'Spin + Drain')
        assert.equal(ha.devices[DEVICE_ID].properties.smart_course, 'Spin')
        assert.equal(ha.devices[DEVICE_ID].properties.downloaded_program, 'Spin')
        assert.equal(ha.devices[DEVICE_ID].properties.ai_dd, 'OFF')

        thinq.emit('data', bare(REC_COTTON_PLUS))
        assert.equal(ha.devices[DEVICE_ID].properties.course, 'Cotton+')
        assert.equal(ha.devices[DEVICE_ID].properties.smart_course, 'None')
        assert.equal(ha.devices[DEVICE_ID].properties.downloaded_program, 'Spin')
    })

    test('decodes captured 0x20 0xEC wash, rinse, spin, dry, cool down, and remote-start frames', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', FRAME_WASH_TO_RINSE)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Rinsing')
        assert.equal(ha.devices[DEVICE_ID].properties.turbowash, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.door_lock, 'OFF')

        thinq.emit('data', FRAME_RINSE_TO_SPIN)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Spinning')
        assert.equal(ha.devices[DEVICE_ID].properties.soil, 'Not selected')
        assert.equal(ha.devices[DEVICE_ID].properties.rinse, 'Not selected')
        assert.equal(ha.devices[DEVICE_ID].properties.turbowash, 'OFF')

        thinq.emit('data', FRAME_DRY_ACTIVE)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Drying')
        assert.equal(ha.devices[DEVICE_ID].properties.course, 'Drying')
        assert.equal(ha.devices[DEVICE_ID].properties.drying_mode, 'Auto')
        assert.equal(ha.devices[DEVICE_ID].properties.cycles, 14)

        thinq.emit('data', bare(REC_COOLDOWN))
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Cool down')
        assert.equal(ha.devices[DEVICE_ID].properties.remote_start, 'OFF')

        thinq.emit('data', FRAME_REMOTE_START_LOCK)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Standby')
        assert.equal(ha.devices[DEVICE_ID].properties.remote_start, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.door_lock, 'OFF')
    })

    test('decodes enveloped 30-byte records identically to bare records', () => {
        const a = makeDevice()
        a.thinq.emit('data', bare(REC_COTTON_PLUS))
        const b = makeDevice()
        b.thinq.emit('data', enveloped(REC_COTTON_PLUS))
        assert.deepEqual(b.ha.devices[DEVICE_ID].properties, a.ha.devices[DEVICE_ID].properties)
    })
})
