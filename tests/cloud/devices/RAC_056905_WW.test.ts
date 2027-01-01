import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/RAC_056905_WW'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'
import { enableMockTimers, tickMockTimers } from '@/tests/helpers/timers'
import * as TLV from '@/util/tlv'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'RAC_056905_WW'
const META: Metadata = { modelId: MODEL_ID, modelName: 'TEST', swVersion: '1.0' }

// Real packet captures from a RAC_056905_WW air conditioner.

// Capability request
const CAPS_REQUEST_HEX = '01010400000065020201027D416A0D'

// Capability response (response to query 0x1F5/1). Contains TLV t=0x2DA (eeprom checksum),
// which triggers `isCapsResponse`
const CAPS_RESPONSE_HEX =
    '0000040000008702010249' +
    'B001B05057B0A0017CB0C1B103B306B34FB4C7B582B541B543B6A04D81B6F0690409B701BC40BD47' +
    'B5C0B61024B643B5C1B600B643B5C2B600B643B5C4B61026B643B5C6B6102CB643' +
    '44E1'

// Comprehensive state response (response to query 0x1F5/2).
// Contains TLV t=0x1f7 (power), which triggers `isValuesResponse`
//      t=0x1f9 l=0 v=0x4 (4)   mode=heat
//      t=0x1f7 l=0 v=0x1 (1)   power=ON
//      t=0x1fa l=0 v=0x3 (3)   fan=low
//      t=0x1fd l=1 v=0x29 (41) current_temp=20.5
//      t=0x1fe l=1 v=0x26 (38) set_temp=19
//      ...
const QUERY_RESPONSE_HEX =
    '00000400000087020415' +
    '777E447DC17E837F50297F9026C840C880C8C08340838083C0868086C0870087C0894088408A1011' +
    '8A505A8A8F8CA0C0BA8CD010ACE00164D540D580C900CAD0A0CB1040CB40CB8CCBCFCC1032CC504F' +
    'CC90438B40BF600155BFE00271BFA00155C0200271BE509FBE90A01B01BED050C300C340C0C0C380' +
    '3E6B'

// Live S4NW12JA31A captures (firmware 0x690441, EEPROM checksum 0x4e88).
// The capability response advertises BRIGHTNESS_CONTROL in 0x2d6 bit 1.
const DISPLAY_CAPS_RESPONSE_HEX =
    '000004000000870201F361' +
    'B001B05057B0A0017CB85024B8903CB8D020B9103CBAD024BB103CB0C1B103B306B280B347B4C7' +
    'B582B541B543B6A04E88B6F0690441B701B740BC40BD4FB5C0B6102EB643B5C1B61028B643B5C2' +
    'B61028B643B5C4B6102EB643B5C6B6102EB643EE35'

// Full state response immediately after LIGHT was pressed: 0x21f=0 and the
// physical display was off.
const DISPLAY_OFF_QUERY_RESPONSE_HEX =
    '0000040000008702042679' +
    '7E447DC17E827F502A7F9030C840C880C8C08340838083C0868086C0870087C08F80894088408A10' +
    '2A8A50548A8F8C90238CC2ACE0027ACA00D540D580C900CAD0B8CB1061CB40CB8CCBCFCC00CC9068' +
    '8B40BF600155BFC0BFA00155C000BE502DBE8CCC504F1B01BED050C340C0C0C380CCC0CD00CD4090000AA0'

// Device notification after writing 0x21f=1; the physical display turned on.
const DISPLAY_ON_NOTIFY_HEX = '0000040000008702047D0287C1BF4D'
const WRITE_DISPLAY_ON_HEX = '010104000000650201010287C1E95D'
const WRITE_DISPLAY_OFF_HEX = '010104000000650201010287C0F97C'

// Device notification: 0x2b3 (power) = 223
const POWER_223_NOTIFY_HEX = '0000040000008702040003ACD0DF0000'

// Bytes that the device sends in response to specific HA setProperty calls. Mode writes attach
// 0x1f7=1 (7DC1), which the captures lack: ACDevice always powers on with a mode write.
const WRITE_MODE_FAN_ONLY_HEX = '01010400000065020101087E427DC17E837F80E609'
const WRITE_MODE_HEAT_HEX = '01010400000065020101097E447DC17E837F902AFD3D'
const WRITE_POWER_OFF_HEX = '01010400000065020101027DC00576'

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    ha.on('setProperty', (id: string, prop: string, value: string) => {
        dev.setProperty(prop, value)
    })
    return { ha, thinq, dev }
}

/** Bring the device through the full caps->values->makeConfig flow using mock timers.
 *  Returns the device with config installed and thinq recorder cleared. */
function buildReadyDevice(t: import('node:test').TestContext) {
    enableMockTimers(t)
    const { ha, thinq, dev } = makeDevice()

    // Constructor sent the queryCaps packet, discard it.
    thinq.resetRecorder()

    // Respond & give other timeouts a chance to fire.
    thinq.emit('data', buf(CAPS_RESPONSE_HEX))
    thinq.emit('data', buf(QUERY_RESPONSE_HEX))
    tickMockTimers(t, 6000)

    thinq.resetRecorder()
    return { ha, thinq, dev }
}

/** A device notification carrying the given TLVs (the CRC is not checked). */
function notify(...tlv: [number, number][]) {
    const body = Buffer.from(TLV.build(tlv.map(([t, v]) => ({ t, v }))))
    return Buffer.concat([Buffer.from([0, 0, 4, 0, 0, 0, 0x87, 2, 4, 0, body.length]), body, Buffer.from([0, 0])])
}

/** The TLVs of each frame sent to the unit. */
const tlvsSent = (thinq: MockThinq2Device) =>
    thinq.outbox.map((b) => TLV.parse(b.subarray(11, b.length - 2)).map(({ t, v }) => [t, v]))

describe(MODEL_ID, () => {
    function checkDisplayLight(t: import('node:test').TestContext, caps: Buffer) {
        enableMockTimers(t)
        const { ha, thinq, dev } = makeDevice()
        thinq.resetRecorder()

        thinq.emit('data', caps)
        thinq.emit('data', buf(DISPLAY_OFF_QUERY_RESPONSE_HEX))
        tickMockTimers(t, 6000)

        // makeConfig() issues a fresh values query; replay its captured
        // response now that the display field is registered.
        thinq.emit('data', buf(DISPLAY_OFF_QUERY_RESPONSE_HEX))

        const component = ha.devices[DEVICE_ID]!.config!.components.displaylight as Record<string, unknown>
        assert.equal(component.platform, 'switch')
        assert.equal(component.name, 'Display light')
        assert.equal(component.entity_category, 'config')
        assert.equal(ha.getProperty(DEVICE_ID, 'displaylight', 'state'), 'OFF')

        thinq.emit('data', buf(DISPLAY_ON_NOTIFY_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'displaylight', 'state'), 'ON')

        thinq.resetRecorder()
        ha.setProperty(DEVICE_ID, 'displaylight', 'command', 'ON')
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), WRITE_DISPLAY_ON_HEX)

        thinq.resetRecorder()
        ha.setProperty(DEVICE_ID, 'displaylight', 'command', 'OFF')
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), WRITE_DISPLAY_OFF_HEX)

        dev.drop()
    }

    test('verified S4NW12JA31A exposes and reports the display light', (t) => {
        checkDisplayLight(t, buf(DISPLAY_CAPS_RESPONSE_HEX))
    })

    test('EEPROM 0x4e28 exposes the display light with 1 meaning on', (t) => {
        checkDisplayLight(t, notify([0x2d6, 2], [0x2da, 0x4e28], [0x2db, 0x690457]))
    })

    test('does not expose display light for an unverified hardware revision', (t) => {
        const { ha, dev } = buildReadyDevice(t)
        assert.equal(ha.devices[DEVICE_ID]!.config!.components.displaylight, undefined)
        dev.drop()
    })

    test('caps and values responses triggers config publish', (t) => {
        enableMockTimers(t)
        const { ha, thinq, dev } = makeDevice()
        thinq.resetRecorder() // discard the queryCaps from the constructor

        thinq.emit('data', buf(CAPS_RESPONSE_HEX))
        thinq.emit('data', buf(QUERY_RESPONSE_HEX))

        // allow timed events to process
        tickMockTimers(t, 6000)
        const device = ha.devices[DEVICE_ID]
        assert.ok(device, 'HA configuration published')

        // Config exposes the climate component with all five base fields registered.
        const components = device.config!.components as Record<string, Record<string, unknown>>
        assert.ok(components.climate, 'climate component')
        assert.equal(components.climate.platform, 'climate')

        // Capability bits from the captured caps response unlocked these optional components.
        assert.ok(components.jet, 'jet (because 0x2CD bits 0x1|0x2)')
        assert.ok(components.energysave, 'energysave (because 0x2CC bit 0x2)')
        assert.ok(components.autodry, 'autodry (because 0x2CC bit 0x4)')
        assert.ok(components.sleeptimer, 'sleeptimer (because 0x2D3 bit 0x1)')
        assert.ok(components.starttimer, 'starttimer (because 0x2D3 bit 0x4)')
        assert.ok(components.stoptimer, 'stoptimer (because 0x2D3 bit 0x4)')
        // Conversely, airclean (0x2CC bit 0x1) is not unlocked.
        assert.ok(!components.airclean, 'airclean off (0x2CC bit 0x1 unset)')

        // Swing modes registered because 0x2CD has both 0x4 and 0x8.
        assert.deepEqual(components.climate.swing_modes, ['1', '2', '3', '4', '5', '6', 'on', 'off'])
        assert.deepEqual(components.climate.swing_horizontal_modes, [
            '1',
            '2',
            '3',
            '4',
            '5',
            '1-3',
            '3-5',
            'on',
            'off',
        ])

        dev.drop()
    })

    test('initial state response publishes all expected HA properties', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t)

        thinq.emit('data', buf(QUERY_RESPONSE_HEX))

        // allow timed events to process
        tickMockTimers(t, 1000)

        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'current_temperature'), 20.5) // 0x29 / 2
        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'temperature_state'), 19) // 0x26 / 2
        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'fan_mode_state'), 'low-medium') // 0x1FA=3
        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'mode_state'), 'heat') // 0x1F9=4 with power=ON
        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'swing_mode_state'), 'off') // 0x321=0
        assert.equal(ha.getProperty(DEVICE_ID, 'climate', 'swing_horizontal_mode_state'), 'off') // 0x322=0
        assert.equal(ha.getProperty(DEVICE_ID, 'autodry', 'state'), 'OFF') // 0x20E=0
        assert.equal(ha.getProperty(DEVICE_ID, 'sleeptimer', 'state'), 0) // 0x21A=0
        assert.equal(ha.getProperty(DEVICE_ID, 'starttimer', 'state'), 0) // 0x21C=0
        assert.equal(ha.getProperty(DEVICE_ID, 'stoptimer', 'state'), 0) // 0x21B=0
        assert.equal(ha.getProperty(DEVICE_ID, 'jet', 'state'), 'OFF')

        // energysave is mode-dependent (cool only). With mode=heat its read_callback returns false,
        // so it must NOT have been published.
        assert.ok(!ha.getProperty(DEVICE_ID, 'energysave', 'state'), 'energysave suppressed in heat mode')

        dev.drop()
    })

    test('energysave is held outside cool and re-sent on entering cool', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t)
        const sentTLVs = () => tlvsSent(thinq)

        ha.setProperty(DEVICE_ID, 'energysave', 'command', 'ON') // in heat
        assert.deepEqual(sentTLVs(), [])

        thinq.emit('data', notify([0x1f9, 0]))
        assert.deepEqual(sentTLVs(), [[[0x20d, 1]]])

        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f9, 4]))
        thinq.emit('data', notify([0x1f9, 0]))
        assert.deepEqual(sentTLVs(), [[[0x20d, 1]]])

        // off is not re-sent: the unit comes back with it off
        ha.setProperty(DEVICE_ID, 'energysave', 'command', 'OFF')
        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f9, 4]))
        thinq.emit('data', notify([0x1f9, 0]))
        assert.deepEqual(sentTLVs(), [])

        dev.drop()
    })

    test('filter usage from the private command, with a reset', (t) => {
        enableMockTimers(t)
        const { ha, thinq, dev } = makeDevice()
        // private command frames sent: [sub command, command]
        const privSent = () => thinq.outbox.filter((b) => b[1] === 0xff).map((b) => [b[8], b[11]])
        // the unit's filter data: used 120 h, lifetime 2000 h, last reset 2026-05-04
        const filterData = () => {
            const data = Buffer.alloc(1 + 3 * 4)
            data.writeUInt32LE(120, 1)
            data.writeUInt32LE(2000, 5)
            data.writeUInt32LE(20260504, 9)
            const head = Buffer.from([0x02, 0xff, 4, 0, 0, 0, 0x87, 0xfd, 0x03, 0, data.length])
            return Buffer.concat([head, data, Buffer.from([0, 0])])
        }

        thinq.emit('data', buf(CAPS_RESPONSE_HEX))
        thinq.emit('data', buf(QUERY_RESPONSE_HEX))
        thinq.resetRecorder()
        tickMockTimers(t, 1000) // setMaskingInfo settles, the probe goes out
        assert.deepEqual(privSent(), [[0x02, 0x02]], 'filter query')
        assert.ok(!(DEVICE_ID in ha.devices), 'config waits for the probe')

        thinq.emit('data', filterData())
        const components = ha.devices[DEVICE_ID]!.config!.components
        assert.ok(components.filterused && components.filterlife && components.changeddate && components.filterreset)
        assert.equal(ha.getProperty(DEVICE_ID, 'filterused', 'state'), 120)
        assert.equal(ha.getProperty(DEVICE_ID, 'filterlife', 'state'), 2000)
        assert.equal(ha.getProperty(DEVICE_ID, 'changeddate', 'state'), '2026-05-04')

        // a reset queries first, then writes the reset with the known lifetime
        thinq.resetRecorder()
        ha.setProperty(DEVICE_ID, 'filterreset', 'command', 'PRESS')
        assert.deepEqual(privSent(), [[0x02, 0x02]])
        thinq.emit('data', filterData())
        assert.deepEqual(privSent(), [
            [0x02, 0x02],
            [0x01, 0x02],
        ])

        dev.drop()
    })

    test('HA write climate-mode=fan_only emits expected bytes', (t) => {
        const { thinq, dev, ha } = buildReadyDevice(t)
        // Pre-state observed in the capture at the moment of this write.
        dev.raw_clip_state[0x1fa] = 3
        dev.raw_clip_state[0x1fe] = 0

        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'fan_only')

        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), WRITE_MODE_FAN_ONLY_HEX.toUpperCase())

        dev.drop()
    })

    test('HA write climate-mode=heat emits expected bytes', (t) => {
        const { thinq, dev, ha } = buildReadyDevice(t)
        // Pre-state observed in the capture at the moment of this write.
        dev.raw_clip_state[0x1fa] = 3
        dev.raw_clip_state[0x1fe] = 42 // 21C

        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'heat')

        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), WRITE_MODE_HEAT_HEX.toUpperCase())

        dev.drop()
    })

    test('HA write climate-mode=auto sends Auto (6), with the setpoint, to a unit that offers it', (t) => {
        const { thinq, dev, ha } = buildReadyDevice(t)
        dev.raw_clip_state[0x1fa] = 3
        dev.raw_clip_state[0x1fe] = 42

        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'auto')

        assert.equal(thinq.outbox.length, 1)
        const w = Object.fromEntries(
            TLV.parse(thinq.outbox[0]!.subarray(11, thinq.outbox[0]!.length - 2)).map(({ t, v }) => [t, v]),
        )
        assert.equal(w[0x1f9], 6)
        assert.equal(w[0x1fe], 42)

        dev.drop()
    })

    test('HA write climate-mode=off triggers power=OFF instead of mode write', (t) => {
        const { thinq, dev, ha } = buildReadyDevice(t)
        dev.raw_clip_state[0x1f7] = 1
        dev.raw_clip_state[0x1f9] = 0
        dev.raw_clip_state[0x1fa] = 3
        dev.raw_clip_state[0x1fe] = 42

        ha.setProperty(DEVICE_ID, 'climate', 'mode_command', 'off')

        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), WRITE_POWER_OFF_HEX.toUpperCase())

        dev.drop()
    })

    test('constructor sends a queryCaps packet on the wire', () => {
        const { thinq, dev } = makeDevice()
        if (dev.query_caps_timeout) {
            clearInterval(dev.query_caps_timeout)
            dev.query_caps_timeout = undefined
        }
        assert.equal(thinq.outbox.length, 1)
        assert.equal(hex(thinq.outbox[0]), CAPS_REQUEST_HEX.toUpperCase())
        dev.drop()
    })
    test('power sensor keeps the bias correction for a unit without MOMENTARY_OUTDOOR', (t) => {
        // the captured caps advertise accumMode 0x2d5 = 3 (ACCUMULATE_INDOOR + MOMENTARY_INOUTDOOR)
        const { ha, thinq, dev } = buildReadyDevice(t)
        thinq.emit('data', buf(POWER_223_NOTIFY_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'energy_current', 'state'), 163) // 223 - 60
        dev.drop()
    })

    test('energy sensor with ACCUMULATE_INDOOR, no filter sensors without mFilter', (t) => {
        const { ha, thinq, dev } = buildReadyDevice(t)
        const components = ha.devices[DEVICE_ID]!.config!.components
        assert.ok(components.energy_total)
        assert.ok(!components.filterremaining)

        thinq.emit('data', buf(QUERY_RESPONSE_HEX))
        assert.equal(ha.getProperty(DEVICE_ID, 'energy_total', 'state'), 49338)
        dev.drop()
    })

    test('Jet follows the mode and is re-sent on entering a Jet mode', (t) => {
        // the captured caps advertise Jet in cool and heat; the unit is on, in heat
        const { ha, thinq, dev } = buildReadyDevice(t)

        ha.setProperty(DEVICE_ID, 'jet', 'command', 'ON')
        assert.deepEqual(tlvsSent(thinq), [[[0x323, 2]]])

        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f9, 0])) // to cool: the cool code
        assert.deepEqual(tlvsSent(thinq), [[[0x323, 1]]])

        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f9, 2])) // fan: no Jet, nothing sent
        thinq.emit('data', notify([0x1f7, 0]))
        assert.deepEqual(tlvsSent(thinq), [])
        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0]))
        assert.deepEqual(tlvsSent(thinq), [[[0x323, 1]]])

        // a reading outside a Jet mode is ignored
        thinq.emit('data', notify([0x323, 1]))
        assert.equal(ha.getProperty(DEVICE_ID, 'jet', 'state'), 'ON')
        thinq.emit('data', notify([0x1f9, 2], [0x323, 0]))
        assert.equal(ha.getProperty(DEVICE_ID, 'jet', 'state'), 'ON')

        // off is not re-sent: the unit comes back without Jet
        thinq.emit('data', notify([0x1f9, 0]))
        ha.setProperty(DEVICE_ID, 'jet', 'command', 'OFF')
        thinq.resetRecorder()
        thinq.emit('data', notify([0x1f9, 4]))
        thinq.emit('data', notify([0x1f7, 0]))
        thinq.emit('data', notify([0x1f7, 1], [0x1f9, 0]))
        assert.deepEqual(tlvsSent(thinq), [])

        dev.drop()
    })
})
