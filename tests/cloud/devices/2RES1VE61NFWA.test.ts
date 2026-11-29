import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/2RES1VE61NFWA'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = '2RES1VE61NFWA'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '1.0' }

// Real captures for a 2RES1VE61NFWA (GSX961MCCZ), taken around a Pure N Fresh filter change.
// Panel asks for a filter change: cur[4] = 4.
const SAMPLE_DELTA_AIR_FILTER_REPLACE = buf('AA1E10EC020405010402000001000100020405010402000001000100B9BB')
// Pure N Fresh held 3s, the panel clears the icon: cur[4] 4 -> 2.
const SAMPLE_DELTA_AIR_FILTER_RESET = buf('AA1E10EC020405010402000001000100020405010202000001000100BFBB')

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

describe(MODEL_ID, () => {
    test('a filter-change request publishes fresh_air_filter_replace=ON', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DELTA_AIR_FILTER_REPLACE)

        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.equal(components.fresh_air_filter_replace.device_class, 'problem')
        assert.ok(components.door, 'inherits the 2RES1VE600FWC entities')
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter_replace, 'ON')
        assert.equal(ha.devices[DEVICE_ID].properties.door, 'OFF')
    })

    test('the panel reset clears fresh_air_filter_replace', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DELTA_AIR_FILTER_REPLACE)
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter_replace, 'ON')

        thinq.emit('data', SAMPLE_DELTA_AIR_FILTER_RESET)
        assert.equal(ha.devices[DEVICE_ID].properties.fresh_air_filter_replace, 'OFF')
    })
})
