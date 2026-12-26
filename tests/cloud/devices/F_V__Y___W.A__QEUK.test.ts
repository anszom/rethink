import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/F_V__Y___W.A__QEUK'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const modelId = 'F_V__Y___W.A__QEUK'
const meta = { modelId, modelName: modelId, swVersion: '2.10.71' }

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device('test-id', meta)
    new DUT(ha.asConnection(), thinq, meta)
    return { thinq, props: ha.devices['test-id'].properties }
}

// Captured frames, without MQTT identifiers or network information.
describe(modelId, () => {
    test('Delicate', () => {
        const { thinq, props } = makeDevice()
        const frame = buf('AA2420EB001C010035003520000305040100000000000000020100280064000003004ABB')
        thinq.inject(frame)
        assert.equal(props.course, 'Delicate')
        assert.equal(props.remaining_time, 53)
        assert.equal(props.spin, '800 rpm')
        assert.equal(props.temp, '40 °C')
        assert.equal(props.tub_clean_count, 40)
    })

    test('Cotton', () => {
        const { thinq, props } = makeDevice()
        const frame = buf(
            'AA4220EC001C04033103310100030506010000000042200001040023006400000000001C0601190119010003050601000000004220000106002300640000000081BB',
        )
        thinq.inject(frame)
        assert.equal(props.course, 'Cotton')
        assert.equal(props.initial_time, 85)
        assert.equal(props.spin, '800 rpm')
        assert.equal(props.temp, '60 °C')
        assert.equal(props.tub_clean_count, 35)
    })

    test('Cotton+', () => {
        const { thinq, props } = makeDevice()
        const frame = buf(
            'AA4220EC001C01033803380100030A04010000000000000003010024006400000400001C01041B041B0400030A060100000000000000020100240064000002007BBB',
        )
        thinq.inject(frame)
        assert.equal(props.course, 'Cotton+')
        assert.equal(props.remaining_time, 267)
    })

    test('Drum Clean', () => {
        const { thinq, props } = makeDevice()
        const frame = buf(
            'AA4220EC001C01001600160E00030A00010000000000000001016424006400000100001C01010C010C12000301060100000000000000030100240064000002007BBB',
        )
        thinq.inject(frame)
        assert.equal(props.course, 'Drum Clean')
        assert.equal(props.remaining_time, 72)
    })

    test('Steam', () => {
        const { thinq, props } = makeDevice()
        const frame = buf(
            'AA4220EC001C01033803380100030A04010000000000000003010024006400000400001C01041C041C0100030A06010000008000000004010024006400000400E4BB',
        )
        thinq.inject(frame)
        assert.equal(props.course, 'Cotton')
        assert.equal(props.steam, 'ON')
    })

    test('retain Delicate through spin and end, clear stale fields when off', () => {
        const { thinq, props } = makeDevice()
        thinq.inject(
            buf(
                'AA4220EC001C01003500352000030504010000000000000002010028006400000300001C06003500352000030504010000000002200001060028006400000000F9BB',
            ),
        )
        assert.equal(props.status, 'Washing')
        assert.equal(props.course, 'Delicate')
        thinq.inject(
            buf(
                'AA4220EC001C06002100352000030504010000000042000003060028006400000000001C07002000352000030500010000000042000003070028006400000000B8BB',
            ),
        )
        assert.equal(props.status, 'Rinsing')
        assert.equal(props.course, 'Delicate')
        thinq.inject(
            buf(
                'AA4220EC001C07000B00352000030500010000000042000006070028006400000100001C08000A0035200000050000000000004200000608002800640000010090BB',
            ),
        )
        assert.equal(props.status, 'Spinning')
        assert.equal(props.course, 'Delicate')
        thinq.inject(
            buf(
                'AA4220EC001C08000100352000000500000000000042000006080028006400000100001C0A0000003520000000000000000000400000060A0028006400000100F9BB',
            ),
        )
        assert.equal(props.status, 'End')
        assert.equal(props.course, 'Delicate')
        thinq.inject(
            buf(
                'AA4220EC001C0A0000003520000000000000000000000000060A0028006400000100001C0000000035200000000000000000000000000200002800640000030047BB',
            ),
        )
        assert.equal(props.status, 'Off')
        assert.equal(props.course, 'None')
        assert.equal(props.remaining_time, 0)
        assert.equal(props.initial_time, 0)
    })
})
