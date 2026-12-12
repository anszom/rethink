import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import TLVDevice from '@/cloud/devices/tlv_device'
import { FeatureDescriptions, StateGate, type Requirement } from '@/cloud/devices/feature_info'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import * as TLV from '@/util/tlv'
import { MockHAConnection, MockThinq2Device } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const ID = 0x100

type State = number | 'off'
const COOL = 0
const HEAT = 4
const anyOn: Requirement<State> = { text: 'on', allows: (s) => s !== 'off' },
    coolOnly: Requirement<State> = { text: 'in Cooling', allows: (s) => s === COOL }
const onOff = {
    write_xform: (val: string) => (val === 'ON' ? 1 : 0),
    read_xform: (raw: number) => (raw ? 'ON' : 'OFF'),
}

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, { modelId: 'X', modelName: 'X' })
    const dev = new TLVDevice(ha.asConnection(), thinq)
    clearInterval(dev.query_caps_timeout)
    dev.query_caps_timeout = undefined
    thinq.resetRecorder()

    const config = {
        components: { a: { platform: 'switch' }, b: { platform: 'switch' } },
    } as unknown as DeviceDiscovery
    const comp = (name: string) => config.components[name] as Record<string, any>
    const prop = (name: string) => ha.devices[DEVICE_ID]?.properties[name]
    // the TLVs of each frame sent to the unit
    const sent = () => thinq.outbox.map((b) => TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v]))

    let state: State = 'off'
    const gate = new StateGate<State>(dev, () => state)
    // a state change the device has not reported yet
    const setRawState = (s: State) => (state = s)
    // a report carrying the state
    const setState = (s: State) => {
        state = s
        gate.update()
    }
    return { ha, thinq, dev, config, comp, prop, sent, gate, setRawState, setState }
}

describe('FeatureDescriptions', () => {
    test('adds an attributes topic and publishes the description and requirement', () => {
        const { dev, config, comp, prop } = makeDevice()
        const descriptions = new FeatureDescriptions()

        descriptions.add(config, 'a', 'Does A.', 'AC on')
        descriptions.add(config, 'b', 'Does B.')
        assert.equal(comp('a').json_attributes_topic, '$this/a-attributes')
        assert.ok(descriptions.has('a'))

        descriptions.publish(dev)
        assert.deepEqual(JSON.parse(prop('a-attributes') as string), { description: 'Does A.', requires: 'AC on' })
        assert.deepEqual(JSON.parse(prop('b-attributes') as string), {
            description: 'Does B.',
            requires: 'nothing, always available',
        })
    })

    test('ignores an entity the config does not have', () => {
        const { dev, config, prop } = makeDevice()
        const descriptions = new FeatureDescriptions()

        descriptions.add(config, 'missing', 'Nothing.')
        assert.ok(!descriptions.has('missing'))
        assert.equal(config.components.missing, undefined)

        descriptions.publish(dev)
        assert.equal(prop('missing-attributes'), undefined)
    })
})

describe('StateGate', () => {
    test('gate() adds a per-entity availability topic', () => {
        const { config, comp, gate } = makeDevice()

        gate.gate(config, 'a', anyOn)
        assert.deepEqual(comp('a').availability, [
            { topic: '$this/availability' },
            { topic: '$rethink/availability' },
            { topic: '$this/a-available' },
        ])
        assert.equal(comp('a').availability_mode, 'all')
        assert.equal(comp('b').availability, undefined)

        gate.gate(config, 'missing', anyOn)
        assert.equal(config.components.missing, undefined)
    })

    test('availability follows the state', () => {
        const { config, prop, gate, setState } = makeDevice()
        gate.gate(config, 'a', anyOn)
        gate.gate(config, 'b', coolOnly)

        gate.publishAvailability()
        assert.equal(prop('a-available'), 'offline')
        assert.equal(prop('b-available'), 'offline')

        setState(HEAT)
        assert.equal(prop('a-available'), 'online')
        assert.equal(prop('b-available'), 'offline')

        setState(COOL)
        assert.equal(prop('b-available'), 'online')
    })

    test('update() republishes only when the state changes', (t) => {
        const { dev, config, gate, setState } = makeDevice()
        gate.gate(config, 'a', anyOn)
        // count the calls: the device itself drops repeated values
        const publish = t.mock.method(dev, 'publishProperty')

        setState(COOL) // the first update counts as a change
        assert.equal(publish.mock.callCount(), 1)

        setState(COOL)
        assert.equal(publish.mock.callCount(), 1)

        setState(HEAT)
        assert.equal(publish.mock.callCount(), 2)
    })

    test('met() reads the current state, not the last update', () => {
        const { gate, setState, setRawState } = makeDevice()
        setState('off')

        setRawState(COOL)
        assert.ok(gate.met(coolOnly))
    })
})

describe('StateGate.addField', () => {
    test('creates a gated switch, optimistic only when remembering', () => {
        const { config, comp, gate } = makeDevice()

        gate.addField(config, ID, 'x', { name: 'X' }, onOff, false, anyOn)
        gate.addField(config, ID + 1, 'y', { platform: 'select', options: ['1'] }, onOff, true, anyOn)

        assert.equal(comp('x').platform, 'switch')
        assert.equal(comp('x').unique_id, '$deviceid-x')
        assert.equal(comp('x').entity_category, 'config')
        assert.equal(comp('x').optimistic, undefined)
        assert.equal(comp('x').availability.at(-1).topic, '$this/x-available')
        assert.equal(comp('x').state_topic, '$this/x-')
        assert.equal(comp('x').command_topic, '$this/x-/set')

        assert.equal(comp('y').platform, 'select')
        assert.equal(comp('y').optimistic, true)
    })

    test('ignores reads and drops writes outside the required state', () => {
        const { dev, config, prop, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, false, coolOnly)

        setState(HEAT)
        dev.processKeyValue(ID, 1)
        assert.equal(prop('x-'), undefined)
        dev.setProperty('x-', 'ON')
        assert.deepEqual(sent(), [])

        setState(COOL)
        dev.processKeyValue(ID, 1)
        assert.equal(prop('x-'), 'ON')
        dev.setProperty('x-', 'OFF')
        assert.deepEqual(sent(), [[[ID, 0]]])
    })

    test('without remember, a dropped write is not sent later', () => {
        const { dev, config, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, false, coolOnly)

        setState(HEAT)
        dev.setProperty('x-', 'ON')
        setState(COOL)
        assert.deepEqual(sent(), [])
    })

    test('with remember, the last value is re-sent when the state changes to an accepted one', () => {
        const { dev, thinq, config, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, true, anyOn)

        setState('off')
        dev.setProperty('x-', 'ON') // held while off
        assert.deepEqual(sent(), [])

        setState(COOL)
        assert.deepEqual(sent(), [[[ID, 1]]])

        thinq.resetRecorder()
        setState(COOL) // no change, nothing sent
        assert.deepEqual(sent(), [])

        setState(HEAT) // another accepted state: sent again
        assert.deepEqual(sent(), [[[ID, 1]]])

        thinq.resetRecorder()
        setState('off')
        assert.deepEqual(sent(), [])
    })

    test('with remember, a value read from the unit replaces the requested one', () => {
        const { dev, thinq, config, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, true, anyOn)

        setState(COOL)
        dev.setProperty('x-', 'ON')
        dev.processKeyValue(ID, 0) // the unit reports it off

        thinq.resetRecorder()
        setState('off')
        setState(HEAT)
        assert.deepEqual(sent(), [[[ID, 0]]])
    })

    test('without gateAvailability, the entity is not gated but reads and writes still are', () => {
        const { dev, config, comp, prop, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, true, anyOn, { gateAvailability: false })

        assert.equal(comp('x').availability, undefined)
        setState('off')
        assert.equal(prop('x-available'), undefined)

        dev.processKeyValue(ID, 1)
        assert.equal(prop('x-'), undefined)
        dev.setProperty('x-', 'ON') // held while off
        assert.deepEqual(sent(), [])

        setState(COOL)
        assert.deepEqual(sent(), [[[ID, 1]]])
    })

    test('with resendOnEdges, the value is re-sent only on entering an accepted state', () => {
        const { dev, thinq, config, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, true, anyOn, { resendOnEdges: true })

        setState('off')
        dev.setProperty('x-', 'ON')
        setState(COOL)
        assert.deepEqual(sent(), [[[ID, 1]]])

        thinq.resetRecorder()
        setState(HEAT) // accepted before and after: not sent
        assert.deepEqual(sent(), [])

        setState('off')
        setState(HEAT)
        assert.deepEqual(sent(), [[[ID, 1]]])
    })

    test('with a remember callback, other values forget the setting', () => {
        const { dev, thinq, config, sent, gate, setState } = makeDevice()
        const xform = { write_xform: (val: string) => Number(val), read_xform: (raw: number) => String(raw) }
        gate.addField(config, ID, 'x', {}, xform, (val) => val !== '4', anyOn)

        setState(COOL)
        dev.setProperty('x-', '1')
        dev.processKeyValue(ID, 4) // the unit reports a value not to remember

        thinq.resetRecorder()
        setState('off')
        setState(HEAT)
        assert.deepEqual(sent(), [])

        dev.setProperty('x-', '4') // nor when written
        thinq.resetRecorder()
        setState('off')
        setState(COOL)
        assert.deepEqual(sent(), [])

        dev.processKeyValue(ID, 2) // a remembered value again
        setState('off')
        setState(HEAT)
        assert.deepEqual(sent(), [[[ID, 2]]])
    })

    test('with a remember callback rejecting off, only on is re-sent', () => {
        const { dev, thinq, config, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, (val) => val !== 'OFF', anyOn)

        setState(COOL)
        dev.setProperty('x-', 'ON')
        thinq.resetRecorder()
        setState(HEAT)
        assert.deepEqual(sent(), [[[ID, 1]]])

        dev.setProperty('x-', 'OFF')
        thinq.resetRecorder()
        setState(COOL)
        assert.deepEqual(sent(), [])

        dev.setProperty('x-', 'ON')
        dev.processKeyValue(ID, 0) // the unit ends it
        thinq.resetRecorder()
        setState(HEAT)
        assert.deepEqual(sent(), [])
    })

    test('with resendOnEdges, the first report counts as an edge', () => {
        const { dev, config, sent, gate, setState } = makeDevice()
        gate.addField(config, ID, 'x', {}, onOff, true, anyOn, { resendOnEdges: true })

        dev.setProperty('x-', 'ON') // before any report: the state reads 'off'
        setState(COOL)
        assert.deepEqual(sent(), [[[ID, 1]]])
    })
})
