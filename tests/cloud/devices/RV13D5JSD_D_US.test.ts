import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/RV13D5JSD_D_US'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'RV13D5JSD_D_US'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '0.0.0' }

// All fixtures below are unmodified frames captured from a DLEX4200B. They cover the physical dial
// walk, option-button walk and complete runs rather than relying on synthetic records.
const EB_OFF = buf('AA2330EB001B000039003900000000000400000000A800000001000000CA000000B9BB')

const NORMAL = buf(
    'AA4030EC001B010001000100000000000400000040A800000000000000CA000000001B010039003903000304000400000040AA00000000000000CA0000007FBB',
)
const SMALL_LOAD = buf(
    'AA4030EC001B010037003707000303000400000040A800000000000000CA000000001B01001E001E09000305000400000040A800000000000000CA00000027BB',
)
const SPORTSWEAR = buf(
    'AA4030EC001B010019001910000005000400000040A800000000000000CA000000001B01001B001B0B000303000400000040A800000000000000CA0000006DBB',
)
const ANTIBACTERIAL = buf(
    'AA4030EC001B01001E001E09000305000400000040A800000000000000CA000000001B01010A010A08000505000400000040A800000000000000CA0000004ABB',
)

const TIME_DRY_60 = buf(
    'AA4030EC001B010028002812000003030400000040A800000000000002CA000000001B010100010012000005050400000040A800000000000000CA00000067BB',
)
const TIME_DRY_20 = buf(
    'AA4030EC001B010100010012000005050400000040A800000000000000CA000000001B010014001412000005010400000040A800000000000000CA0000005DBB',
)
const TEMP_ULTRA_LOW = buf(
    'AA4030EC001B010028002812000005030400000040A800000000000000CA000000001B010028002812000001030400000040A800000000000000CA0000002FBB',
)
const LESS_TIME = buf(
    'AA4030EC001B010014001412000005010400000040A800000000000000CA000000001B01000F000F120000050104FB000040A800000000000000CA0000004EBB',
)
const MORE_TIME = buf(
    'AA4030EC001B01000F000F120000050104FB000040A800000000000000CA000000001B010014001412000005010400000040A800000000000000CA0000004EBB',
)

const SIGNAL_OFF = buf(
    'AA4030EC001B010014001412000005010400000040A800000000000000CA000000001B010014001412000005010000000040A800000000000000CA00000073BB',
)
const SIGNAL_HIGH = buf(
    'AA4030EC001B010014001412000005010000000040A800000000000000CA000000001B010014001412000005010400000040A800000000000000CA00000073BB',
)
const WRINKLE_CARE_ON = buf(
    'AA4030EC001B010014001412000005010400000040A800000000000000CA000000001B010014001412000005010400000050A800000000000000CA0000006FBB',
)
const WRINKLE_CARE_OFF = buf(
    'AA4030EC001B010014001412000005010400000050A800000000000000CA000000001B010014001412000005010400000040A800000000000000CA0000006FBB',
)
const DAMP_DRY_ON = buf(
    'AA4030EC001B010036003601000305000400000040A800000000000000CA000000001B010036003601000305000400000048A800000000000000CA000000C9BB',
)
const DAMP_DRY_OFF = buf(
    'AA4030EC001B010036003601000305000400000048A800000000000000CA000000001B010036003601000305000400000040A800000000000000CA000000C9BB',
)
const REDUCE_STATIC_ON = buf(
    'AA4030EC001B010036003601000305000400000040A800000000000000CA000000001B010034003401000305000400000042A800000000000005CA000000C2BB',
)
const REDUCE_STATIC_OFF = buf(
    'AA4030EC001B010034003401000305000400000042A800000000000005CA000000001B010036003601000305000400000040A800000000000002CA000000CCBB',
)
const TURBO_STEAM_ON = buf(
    'AA4030EC001B010036003601000305000400000040A800000000000002CA000000001B010036003601000305000400000040AC00000000000000CA000000CFBB',
)
const TURBO_STEAM_OFF = buf(
    'AA4030EC001B010036003601000305000400000040AC00000000000000CA000000001B010036003601000305000400000040A800000000000000CA000000CDBB',
)

const DRYING = buf(
    'AA4030EC001B000001000100000000000400000040A80001A738000000CA000000001B320039003903000304000400000000AB00000001000000CA000000A9BB',
)
const COOLING = buf(
    'AA4030EC001B320006010303000304000400000000AB00068801000000CA000000001B330005010203000304000400000000AB0006B032000000CA00000065BB',
)
const END = buf(
    'AA4030EC001B330001010903000304000400000000AB0006D632000000CA000000001B040001010903000304000400000040AA0006D633000000CA000000BEBB',
)
const WRINKLE_CARE_RUNNING = buf(
    'AA4030EC001B040001000A15000004000400000050A80001A733000002CA000000001B380001000115000004000400000050A90001A704000002CA0000009ABB',
)
const SETTLES_OFF = buf(
    'AA4030EC001B040001010903000304000400000040AA0006D633000000CA000000001B000001000100000000000400000040A80006D604000000CA000000E1BB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function feed(frames: Buffer[]) {
    const { ha, thinq } = makeDevice()
    for (const frame of frames) thinq.emit('data', frame)
    return ha.devices[DEVICE_ID].properties
}

describe('RV13D5JSD_D_US', () => {
    test('acks a captured identity frame under the MQTT ack command', () => {
        const { thinq } = makeDevice()
        // Identity frame captured from this dryer on 2026-10-04.
        thinq.emit(
            'data',
            buf(
                'AA3730310201534141333839363434333200006322000080000000000002534141333839363433313400001FF2000080000000000081BB',
            ),
        )
        // Expected response from the shared AABB acknowledgment protocol.
        assert.deepEqual(thinq.sent, [{ cmd: 'ack', type: 1, data: 'AA08F000310482BB' }])
        assert.equal(thinq.outbox.length, 0)
    })

    test('does not ack ordinary EB and EC status frames', () => {
        const { thinq } = makeDevice()
        thinq.emit('data', EB_OFF)
        thinq.emit('data', NORMAL)
        assert.deepEqual(thinq.sent, [])
        assert.equal(thinq.outbox.length, 0)
    })

    test('an unknown phase clears the previous status instead of reporting Running', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', NORMAL)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Standby')

        // Deliberate synthetic mutation, not an observed dryer phase.
        const unknown = Buffer.from(NORMAL)
        unknown[35] = 0x7f
        unknown[unknown.length - 2] = (unknown.subarray(0, -2).reduce((sum, byte) => sum + byte, 0) & 0xff) ^ 0x55
        thinq.emit('data', unknown)

        // The HA mock represents an undefined sensor value as 'None'.
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'None')
    })

    test('power-off button sends the command captured from the ThinQ app', () => {
        const { thinq, dev } = makeDevice()
        dev.setProperty('power_off', 'PRESS')
        assert.deepEqual(
            thinq.outbox.map((b) => b.toString('hex')),
            ['aa09f0240101009cbb'],
        )

        dev.setProperty('power_off', 'not-a-press')
        assert.equal(thinq.outbox.length, 1)
    })

    test('0xEB reconnect snapshot decodes as Off', () => {
        const p = feed([EB_OFF])
        assert.equal(p.power, 'OFF')
        assert.equal(p.status, 'Off')
        assert.equal(p.course, 'None')
        assert.equal(p.dry_completed, 'OFF')
    })

    test('dial course, time, dry-level and temperature fields decode from captured values', () => {
        let p = feed([NORMAL])
        assert.equal(p.course, 'Normal')
        assert.equal(p.remaining_time, 57)
        assert.equal(p.initial_time, 57)
        assert.equal(p.dry_level, 'Normal')
        assert.equal(p.temp, 'Mid High')
        assert.equal(p.energy_saver, 'ON')

        p = feed([SMALL_LOAD])
        assert.equal(p.course, 'Small Load')
        assert.equal(p.remaining_time, 30)
        assert.equal(p.temp, 'High')

        p = feed([SPORTSWEAR])
        assert.equal(p.course, 'Sportswear')
        assert.equal(p.remaining_time, 27)
        assert.equal(p.temp, 'Medium')

        p = feed([ANTIBACTERIAL])
        assert.equal(p.course, 'Antibacterial')
        assert.equal(p.remaining_time, 70)
        assert.equal(p.dry_level, 'Very')
    })

    test('Time Dry button cycles setting codes and its temperature can be changed', () => {
        let p = feed([TIME_DRY_60])
        assert.equal(p.course, 'Time Dry')
        assert.equal(p.remaining_time, 60)
        assert.equal(p.time_dry_setting, 60)
        assert.equal(p.temp, 'High')

        p = feed([TIME_DRY_60, TIME_DRY_20])
        assert.equal(p.remaining_time, 20)
        assert.equal(p.time_dry_setting, 20)

        p = feed([TEMP_ULTRA_LOW])
        assert.equal(p.temp, 'Ultra Low')
    })

    test('More/Less Time is decoded as a signed minute adjustment', () => {
        let p = feed([LESS_TIME])
        assert.equal(p.remaining_time, 15)
        assert.equal(p.more_less_time, -5)

        p = feed([LESS_TIME, MORE_TIME])
        assert.equal(p.remaining_time, 20)
        assert.equal(p.more_less_time, 0)
    })

    test('Signal and each captured option bit toggle without colliding', () => {
        assert.equal(feed([SIGNAL_OFF]).signal, 'Off')
        assert.equal(feed([SIGNAL_OFF, SIGNAL_HIGH]).signal, 'High')

        let p = feed([WRINKLE_CARE_ON])
        assert.equal(p.wrinkle_care, 'ON')
        assert.equal(p.damp_dry_signal, 'OFF')
        assert.equal(p.reduce_static, 'OFF')
        p = feed([WRINKLE_CARE_ON, WRINKLE_CARE_OFF])
        assert.equal(p.wrinkle_care, 'OFF')

        p = feed([DAMP_DRY_ON])
        assert.equal(p.damp_dry_signal, 'ON')
        assert.equal(p.wrinkle_care, 'OFF')
        p = feed([DAMP_DRY_ON, DAMP_DRY_OFF])
        assert.equal(p.damp_dry_signal, 'OFF')

        p = feed([REDUCE_STATIC_ON])
        assert.equal(p.reduce_static, 'ON')
        assert.equal(p.load_item, 5)
        p = feed([REDUCE_STATIC_ON, REDUCE_STATIC_OFF])
        assert.equal(p.reduce_static, 'OFF')

        p = feed([TURBO_STEAM_ON])
        assert.equal(p.turbo_steam, 'ON')
        p = feed([TURBO_STEAM_ON, TURBO_STEAM_OFF])
        assert.equal(p.turbo_steam, 'OFF')
    })

    test('full run decodes Drying, Cooling and End, then latches completion through Off', () => {
        let p = feed([DRYING])
        assert.equal(p.status, 'Drying')
        assert.equal(p.dry_completed, 'OFF')

        p = feed([DRYING, COOLING])
        assert.equal(p.status, 'Cooling')

        p = feed([DRYING, COOLING, END])
        assert.equal(p.status, 'End')
        assert.equal(p.dry_completed, 'ON')
        assert.equal(p.remaining_time, 0)

        p = feed([DRYING, COOLING, END, SETTLES_OFF])
        assert.equal(p.status, 'Off')
        assert.equal(p.power, 'OFF')
        assert.equal(p.dry_completed, 'ON')

        p = feed([DRYING, COOLING, END, SETTLES_OFF, NORMAL])
        assert.equal(p.dry_completed, 'OFF')
    })

    test('post-completion Wrinkle Care is a state and keeps completion latched', () => {
        const p = feed([END, WRINKLE_CARE_RUNNING])
        assert.equal(p.status, 'Wrinkle care')
        assert.equal(p.power, 'ON')
        assert.equal(p.remaining_time, 0)
        assert.equal(p.dry_completed, 'ON')
    })

    test('start requests a status snapshot', () => {
        const { thinq, dev } = makeDevice()
        dev.start()
        assert.deepEqual(
            thinq.outbox.map((b) => b.toString('hex')),
            ['aa0ef0ed1121010000001800b5bb'],
        )
    })

    test('unrelated and truncated frames are ignored', () => {
        // 0x72 is decoded now: the gas variant of this model reports only heartbeat and summary.
        for (const junk of ['AA0A30EC001B010029BB', '001122']) {
            const { ha, thinq } = makeDevice()
            thinq.emit('data', buf(junk))
            assert.deepEqual(ha.devices[DEVICE_ID].properties, {})
        }
    })
})

// ── Gas variant (DLGX4501B) ────────────────────────────────────────────────────
// Real captures from the gas unit: 0x72 heartbeat and 0xE2 end-of-cycle summaries.

const GAS_HB_RUNNING = buf('AA09307200C9004BBB')
const GAS_HB_STOPPED = buf('AA09307200C80048BB')
const GAS_HB_TRANSIENT_ZERO = buf('AA09307200000000BB')
const GAS_HB_WRONG_CLASS = buf('AA09207200C9004BBB')

// Normal, 1:03, Normal dry level, Med High, Energy Saver on (panel photo).
const GAS_E2_END_OF_CYCLE = buf('AA2330E2031B320103010303000304000000000000AB0001870100000072000000B2BB')
const GAS_E2_TOWELS = buf('AA2330E2031B320037003702000304000000000000A90000B701000000720000002CBB')
const GAS_E2_BEDDING = buf('AA2330E2031B320105010507000503000000000000A900000F010000007200000020BB')
const GAS_E2_NORMAL_ENERGY_SAVER_OFF = buf('AA2330E2031B3200290029030003040000000000002904009D01000000720000009DBB')
const GAS_E2_HEAVY_DUTY_HIGH = buf('AA2330E2031B3200360036010003050000000000002D0000EC010000007200000065BB')
const GAS_E2_TOWELS_DAMP = buf('AA2330E2031B32003100310200010400000000000029000012010000007200000013BB')
const GAS_E2_DELICATES_LESS = buf('AA2330E2031B32000F000F050002020000000000002900000E010000007200000055BB')
const GAS_E2_SMALL_LOAD_WRINKLE_CARE = buf('AA2330E2031B32002300230900040500000000001029000013010000007200000013BB')
const GAS_E2_SPORTSWEAR_REDUCE_STATIC = buf('AA2330E2031B32001900190B0003030000000000022900002401000005720000006CBB')
const GAS_E2_PERM_PRESS = buf('AA2330E2031B32002000200400030300000000000029000017010000007200000079BB')
const GAS_E2_ANTIBACTERIAL = buf('AA2330E2031B32010A010A0800050500000000000029000014010000007200000052BB')
const GAS_E2_STEAM_SANITARY = buf('AA2330E2031B32001F001F16000005000000000000290000A3010000007200000092BB')
const GAS_E2_AIR_DRY = buf('AA2330E2031B32001E001E110000000000000000002900007A0100000072000000C7BB')
const GAS_E2_MANUAL_TIME_DRY_ULTRA_LOW = buf('AA2330E2031B320028002812000001030000000000290000A3010000007200000081BB')
const GAS_E2_TIME_DRY_20 = buf('AA2330E2031B32001400141200000501000000000028000052010000007200000009BB')
const GAS_E2_TIME_DRY_40 = buf('AA2330E2031B320028002812000001030000000000290000A3010000007200000081BB')
const GAS_E2_SPEED_DRY = buf('AA2330E2031B3200190019100000050000000000002900006601000000720000002DBB')
const GAS_E2_STEAM_CYCLE = buf('AA2330E2031B32000A000A15000004000000000000A90000420100000272000000E9BB')

describe(`${MODEL_ID} gas variant`, () => {
    test('0x72 heartbeat drives power and status', () => {
        const { ha, thinq } = makeDevice()
        const props = () => ha.devices[DEVICE_ID].properties

        thinq.emit('data', GAS_HB_RUNNING)
        assert.equal(props().power, 'ON')
        assert.equal(props().status, 'Drying')

        thinq.emit('data', GAS_HB_STOPPED)
        assert.equal(props().power, 'OFF')
        assert.equal(props().status, 'Off')
    })

    test('0x72 transient 0x00 value is treated as not running (real capture)', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', GAS_HB_RUNNING)
        assert.equal(ha.devices[DEVICE_ID].properties.power, 'ON')

        thinq.emit('data', GAS_HB_TRANSIENT_ZERO)
        assert.equal(ha.devices[DEVICE_ID].properties.power, 'OFF')
    })

    test('a heartbeat from the washer class byte is ignored', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', GAS_HB_WRONG_CLASS)
        assert.equal(ha.devices[DEVICE_ID].properties.power, undefined)
    })

    test('0xE2 summary fills the last cycle settings (real captures)', () => {
        const props = feed([GAS_E2_END_OF_CYCLE])
        assert.equal(props.course, 'Normal')
        assert.equal(props.initial_time, 63)
        assert.equal(props.remaining_time, 0)
        assert.equal(props.temp, 'Mid High')
        assert.equal(props.dry_level, 'Normal')
        assert.equal(props.energy_saver, 'ON')
        assert.equal(props.dry_completed, 'ON')

        const towels = feed([GAS_E2_TOWELS])
        assert.equal(towels.course, 'Towels')
        assert.equal(towels.initial_time, 55)
        assert.equal(towels.temp, 'Mid High')
        assert.equal(towels.dry_level, 'Normal')

        const bedding = feed([GAS_E2_BEDDING])
        assert.equal(bedding.course, 'Bedding')
        assert.equal(bedding.initial_time, 65)
        assert.equal(bedding.temp, 'Medium')
        assert.equal(bedding.dry_level, 'Very')
        assert.equal(bedding.energy_saver, 'OFF')

        const heavy = feed([GAS_E2_HEAVY_DUTY_HIGH])
        assert.equal(heavy.course, 'Heavy Duty')
        assert.equal(heavy.initial_time, 54)
        assert.equal(heavy.temp, 'High')
        assert.equal(heavy.turbo_steam, 'ON')
        assert.equal(heavy.energy_saver, 'OFF')

        const delicates = feed([GAS_E2_DELICATES_LESS])
        assert.equal(delicates.course, 'Delicates')
        assert.equal(delicates.initial_time, 15)
        assert.equal(delicates.dry_level, 'Less')
        assert.equal(delicates.temp, 'Low')

        const smallLoad = feed([GAS_E2_SMALL_LOAD_WRINKLE_CARE])
        assert.equal(smallLoad.course, 'Small Load')
        assert.equal(smallLoad.dry_level, 'More')
        assert.equal(smallLoad.temp, 'High')
        assert.equal(smallLoad.wrinkle_care, 'ON')
        assert.equal(smallLoad.reduce_static, 'OFF')
        assert.equal(smallLoad.turbo_steam, 'OFF')

        const sportswear = feed([GAS_E2_SPORTSWEAR_REDUCE_STATIC])
        assert.equal(sportswear.course, 'Sportswear')
        assert.equal(sportswear.reduce_static, 'ON')
        assert.equal(sportswear.wrinkle_care, 'OFF')

        const permPress = feed([GAS_E2_PERM_PRESS])
        assert.equal(permPress.course, 'Perm Press')
        assert.equal(permPress.initial_time, 32)

        const antibacterial = feed([GAS_E2_ANTIBACTERIAL])
        assert.equal(antibacterial.course, 'Antibacterial')
        assert.equal(antibacterial.initial_time, 70)
        assert.equal(antibacterial.dry_level, 'Very')
        assert.equal(antibacterial.temp, 'High')

        const steamSanitary = feed([GAS_E2_STEAM_SANITARY])
        assert.equal(steamSanitary.course, 'Steam Sanitary')
        assert.equal(steamSanitary.dry_level, 'Not selected')
        assert.equal(steamSanitary.temp, 'High')

        const airDry = feed([GAS_E2_AIR_DRY])
        assert.equal(airDry.course, 'Air Dry')
        assert.equal(airDry.dry_level, 'Not selected')
        assert.equal(airDry.temp, 'Not selected')

        const steamCycle = feed([GAS_E2_STEAM_CYCLE])
        assert.equal(steamCycle.course, 'Steam Fresh')
        assert.equal(steamCycle.initial_time, 10)

        const towelsDamp = feed([GAS_E2_TOWELS_DAMP])
        assert.equal(towelsDamp.course, 'Towels')
        assert.equal(towelsDamp.dry_level, 'Damp')
        assert.equal(towelsDamp.energy_saver, 'OFF')

        const manual = feed([GAS_E2_MANUAL_TIME_DRY_ULTRA_LOW])
        assert.equal(manual.course, 'Time Dry')
        assert.equal(manual.time_dry_setting, 40)
        assert.equal(manual.temp, 'Ultra Low')

        const timeDry20 = feed([GAS_E2_TIME_DRY_20])
        assert.equal(timeDry20.initial_time, 20)
        assert.equal(timeDry20.time_dry_setting, 20)
        assert.equal(timeDry20.temp, 'High')

        const timeDry40 = feed([GAS_E2_TIME_DRY_40])
        assert.equal(timeDry40.time_dry_setting, 40)
        assert.equal(timeDry40.temp, 'Ultra Low')

        const speedDry = feed([GAS_E2_SPEED_DRY])
        assert.equal(speedDry.course, 'Speed Dry')
        assert.equal(speedDry.initial_time, 25)
        assert.equal(speedDry.dry_level, 'Not selected')
        assert.equal(speedDry.temp, 'High')
    })

    test('summary does not publish power or status', () => {
        const props = feed([GAS_E2_END_OF_CYCLE])
        assert.equal(props.power, undefined)
        assert.equal(props.status, undefined)
    })

    test('0xE2 is ignored once a live status record has been seen', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', NORMAL)
        assert.equal(ha.devices[DEVICE_ID].properties.course, 'Normal')

        thinq.emit('data', GAS_E2_BEDDING)
        // The electric unit repeats stale values in 0xE2; the live record stays authoritative.
        assert.equal(ha.devices[DEVICE_ID].properties.course, 'Normal')
        assert.equal(ha.devices[DEVICE_ID].properties.initial_time, 57)
    })
})
