import { test } from 'node:test'
import assert from 'node:assert/strict'
import HA_bridge from '@/cloud/ha_bridge'
import HADevice from '@/cloud/devices/base'
import { MockHAConnection } from '../helpers/mocks'

test('discovery resends the values that have not changed since', () => {
    const ha = new MockHAConnection()
    const bridge = new HA_bridge(ha.asConnection())
    const dev = new HADevice(ha.asConnection(), 'id', 'model')
    bridge.haDevices.set(dev.id, dev)

    dev.setConfig(HADevice.config({ modelId: 'model', modelName: 'model' }))
    dev.publishProperty('climate-mode', 'cool')
    dev.publishProperty('climate-temperature', 23)
    dev.publishProperty('climate-temperature', 24)

    const sent: unknown[][] = []
    ha.publishProperty = (...args: unknown[]) => void sent.push(args)
    ha.emit('discovery')

    assert.deepEqual(sent, [
        ['id', 'availability', 'online'],
        ['id', 'climate-mode', 'cool'],
        ['id', 'climate-temperature', 24],
    ])
})
