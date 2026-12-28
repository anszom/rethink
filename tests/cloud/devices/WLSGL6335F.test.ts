import { describe, test, mock } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/WLSGL6335F'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf, hex } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'WLSGL6335F'
const META: Metadata = { modelId: MODEL_ID, modelName: 'WLSGL6335F', swVersion: '20160616' }

// Real frames from an LG LSGL6335F gas slide-in range (modelId WLSGL6335F, thinq2 deviceType 301),
// captured 2026-12-07 while it was driven at the panel, each named for what was done at that second.
// Most are 40 EC (previous + current record); IDLE, BAKE_CLIMBING and CONTROL_LOCK are 40 EB replies
// to the status query.
const SAMPLE_IDLE = buf(
    'AA5140EB0001000000010100FF020100000000000000000000000000000000000000000E000000000000000000000000000000000000000000000000000000000000000000000000000000000000006CBB',
)
const SAMPLE_COOKTOP_ON = buf(
    'AA9C40EC0001000000010100FF020100000000000000000000000000000000000000000E000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000010100FF020100000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000010000000000000000000000000000C4BB',
)
const SAMPLE_DOOR_OPEN = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000101000000000000000000000000000001000000010100FF020100000000000000000000000000000000040000000600000000000000000000000000000000000000000000000000000000010100000000000000000000000000C5BB',
)
const SAMPLE_TIMER_RUNNING = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000020006000000000000000000000000000000000000000000000000000000000102000000000000000000000000000001000000010100FF020100000000000000000000000000000000003B0100060000000000000000000000000000000000000000000000000000000001020000000000000000000000000099BB',
)
const SAMPLE_BAKE_PREHEATING = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000103000000000000000000000000000001000000010100FF020100000001010000000000015E0064000020000000030000000000000000000000000000000000000000000000000000000001030000000000000000000000000039BB',
)
const SAMPLE_BAKE_CLIMBING = buf(
    'AA5140EB0001000000010100FF020100000001010000000000015E01040000200000000300000000000000000000000000000000000000000000000000000000010900000000000000000000000000EBBB',
)
const SAMPLE_BAKE_COOKING = buf(
    'AA9C40EC0001000000010100FF020100000001010000000000015E01590000200000000300000000000000000000000000000000000000000000000000000000010C000000000000000000000000000001000000010100FF020100000002010000000000015E015E0000200000000300000000000000000000000000000000000000000000000000000000010C000000000000000000000000000DBB',
)
const SAMPLE_BROIL_HI = buf(
    'AA9C40EC0001000000010100FF020100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010E000000000000000000000000000001000000010100FF020100000002070000000000000000000000000000000203000000000000000000000000000000000000000000000000000000010E00000000000000000000000000FDBB',
)
const SAMPLE_BROIL_LO = buf(
    'AA9C40EC0001000000010100FF020100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000010F000000000000000000000000000001000000010100FF020100000002070000000000000000000000000000000201000000000000000000000000000000000000000000000000000000010F00000000000000000000000000FDBB',
)
const SAMPLE_CONTROL_LOCK = buf(
    'AA5140EB0001000000010100FF020101000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000010F0000000000000000000000000017BB',
)
// 2026-12-16: the clock format switched to 12-hour by the preference write (F0 43 21, byte 2 = 0x01).
const SAMPLE_CLOCK_12_HOUR = buf(
    'AA9C40EC0001000000010100FF020100000000000000000000000000000000000000000E000000000000000000000000000000000000000000000000000000000000000000000000000000000000000101000000010100FF020100000000000000000000000000000000000000000E00000000000000000000000000000000000000000000000000000000000000000000000000000000000000CCBB',
)
const SAMPLE_AIR_FRY_400 = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000110000000000000000000000000000001000000010100FF02010000000210000000000001900000000020000000030000000000000000000000000000000000000000000000000000000001100000000000000000000000000031BB',
)
const SAMPLE_FROZEN_MEAL_400 = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000111000000000000000000000000000001000000010100FF0201000000020A000000000001900000000020000000030000000000000000000000000000000000000000000000000000000001110000000000000000000000000035BB',
)
const SAMPLE_SLOW_COOK_HI = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000111000000000000000000000000000001000000010100FF0201000000020B0000000000000000000000000000000303000000000000000000000000000000000000000000000000000000011100000000000000000000000000E6BB',
)
const SAMPLE_SLOW_COOK_LO = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000111000000000000000000000000000001000000010100FF0201000000020B0000000000000000000000000000000301000000000000000000000000000000000000000000000000000000011100000000000000000000000000E4BB',
)
const SAMPLE_REMOTE_START = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000112000000000000000000000000000001000000010100FF020100000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000011200000000000000000000000000F6BB',
)
const SAMPLE_CONV_ROAST = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000114000000000000000000000000000001000000010100FF02010000000104000000000001450000000020000000030000000000000000000000000000000000000000000000000000000001140000000000000000000000000041BB',
)
const SAMPLE_CONV_BAKE_400 = buf(
    'AA9C40EC0001000000010100FF0201000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000115000000000000000000000000000001000000010100FF02010000000103000000000001770000000020000000030000000000000000000000000000000000000000000000000000000001150000000000000000000000000012BB',
)
const SAMPLE_BAKE_COOK_TIME = buf(
    'AA9C40EC0001000000010100FF02010000000201000A000A00015E015E00002000000003000000000000000000000000000000000000000000000000000000000115000000000000000000000000000001000000010100FF020100000002013B09000A00015E015E000020000000030000000000000000000000000000000000000000000000000000000001150000000000000000000000000087BB',
)
const SAMPLE_KEEP_WARM = buf(
    'AA9C40EC0001000000010100FF020100000002012E09000A00015E015E00002000000003000000000000000000000000000000000000000000000000000000000116000000000000000000000000000001000000010100FF020100000002012B09000A00015E015E0000280000000300000000000000000000000000000000000000000000000000000000011600000000000000000000000000ACBB',
)
const SAMPLE_ACK = buf('AA084000430060BB')
// Proof and Warm, started on a cooled oven after the panel had refused them hot. Neither sets a
// target temperature. A burner is lit in both.
const SAMPLE_PROOF = buf(
    'AA9C40EC0001000000010100FF020100000002090000000000000000000000000000000200000000000000000000000000000000000000000000000000000000012D000000000000000000000000000001000000010100FF020100000002090000000000000000000000000000000200000000000000000000000000000000000000000000000000000000012E00000000000000000000000000A6BB',
)
const SAMPLE_WARM = buf(
    'AA9C40EC0001000000010100FF020100000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000012E000000000000000000000000000001000000010100FF020100000002080000000000000000000000000000000300000000000000000000000000000000000000000000000000000000012E00000000000000000000000000B2BB',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function props(ha: MockHAConnection) {
    return ha.devices[DEVICE_ID].properties
}

describe(MODEL_ID, () => {
    test('config published on device creation', () => {
        const { ha } = makeDevice()
        const components = ha.devices[DEVICE_ID].config!.components as Record<string, Record<string, unknown>>
        assert.ok(components.oven_status && components.cooktop && components.clock_sync)
        assert.equal(components.clock_sync.platform, 'button')
        assert.equal(components.oven_door.device_class, 'door')
        assert.ok((components.oven_mode.options as string[]).includes('Slow Cook'))
    })

    test('an idle oven: no mode, unknown temperatures, clock format read', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_IDLE)
        const p = props(ha)
        assert.equal(p.oven_status, 'Idle')
        assert.equal(p.oven_mode, 'Off')
        assert.equal(p.oven_level, 'Off')
        assert.equal(p.oven_target_temperature, 'None')
        assert.equal(p.oven_temperature, 'None')
        assert.equal(p.oven_door, 'OFF')
        assert.equal(p.cooktop, 'OFF')
        assert.equal(p.timer, 0)
        assert.equal(p.clock_format, '24-hour')
    })

    test('the clock format follows a switch to 12-hour', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_CLOCK_12_HOUR)
        assert.equal(props(ha).clock_format, '12-hour')
    })

    test('a lit burner shows as the cooktop on', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_COOKTOP_ON)
        assert.equal(props(ha).cooktop, 'ON')
    })

    test('the oven door', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_DOOR_OPEN)
        assert.equal(props(ha).oven_door, 'ON')
    })

    test('the kitchen timer counts down in seconds', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_TIMER_RUNNING)
        assert.equal(props(ha).timer, 119)
    })

    test('a Bake 350: preheating from 100, climbing past 255, cooking at the setpoint', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_BAKE_PREHEATING)
        assert.equal(props(ha).oven_status, 'Preheating')
        assert.equal(props(ha).oven_mode, 'Bake')
        assert.equal(props(ha).oven_target_temperature, 350)
        assert.equal(props(ha).oven_temperature, 100)
        assert.equal(props(ha).remote_start, 'ON')

        thinq.emit('data', SAMPLE_BAKE_CLIMBING)
        assert.equal(props(ha).oven_temperature, 260)

        thinq.emit('data', SAMPLE_BAKE_COOKING)
        assert.equal(props(ha).oven_status, 'Cooking')
        assert.equal(props(ha).oven_temperature, 350)
    })

    test('broil and slow cook report their level; broil does not arm remote start', () => {
        const { ha, thinq } = makeDevice()
        const cases: [Buffer, string, string][] = [
            [SAMPLE_BROIL_HI, 'Broil', 'High'],
            [SAMPLE_BROIL_LO, 'Broil', 'Low'],
            [SAMPLE_SLOW_COOK_HI, 'Slow Cook', 'High'],
            [SAMPLE_SLOW_COOK_LO, 'Slow Cook', 'Low'],
        ]
        for (const [frame, mode, level] of cases) {
            thinq.emit('data', frame)
            assert.equal(props(ha).oven_status, 'Cooking')
            assert.equal(props(ha).oven_mode, mode)
            assert.equal(props(ha).oven_level, level)
            assert.equal(props(ha).oven_target_temperature, 'None')
        }
        thinq.emit('data', SAMPLE_BROIL_HI)
        assert.equal(props(ha).remote_start, 'OFF')
    })

    test('each mode and its setpoint; convection reports the converted temperature', () => {
        const { ha, thinq } = makeDevice()
        const cases: [Buffer, string, number][] = [
            [SAMPLE_AIR_FRY_400, 'Air Fry', 400],
            [SAMPLE_FROZEN_MEAL_400, 'Frozen Meal', 400],
            [SAMPLE_CONV_ROAST, 'Convection Roast', 325],
            [SAMPLE_CONV_BAKE_400, 'Convection Bake', 375],
        ]
        for (const [frame, mode, target] of cases) {
            thinq.emit('data', frame)
            assert.equal(props(ha).oven_mode, mode)
            assert.equal(props(ha).oven_target_temperature, target)
        }
    })

    test('proof and warm: cooking with no target temperature', () => {
        const { ha, thinq } = makeDevice()
        for (const [frame, mode] of [
            [SAMPLE_PROOF, 'Proof'],
            [SAMPLE_WARM, 'Warm'],
        ] as [Buffer, string][]) {
            thinq.emit('data', frame)
            assert.equal(props(ha).oven_status, 'Cooking')
            assert.equal(props(ha).oven_mode, mode)
            assert.equal(props(ha).oven_target_temperature, 'None')
            assert.equal(props(ha).cooktop, 'ON')
        }
    })

    test('a timed bake: cook time, remaining time, keep warm', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_BAKE_COOK_TIME)
        assert.equal(props(ha).cook_time, 600)
        assert.equal(props(ha).remaining_time, 9 * 60 + 59)
        assert.equal(props(ha).keep_warm, 'OFF')

        thinq.emit('data', SAMPLE_KEEP_WARM)
        assert.equal(props(ha).keep_warm, 'ON')
    })

    test('control lock and remote start while idle', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_CONTROL_LOCK)
        assert.equal(props(ha).control_lock, 'ON')
        thinq.emit('data', SAMPLE_REMOTE_START)
        assert.equal(props(ha).control_lock, 'OFF')
        assert.equal(props(ha).remote_start, 'ON')
        assert.equal(props(ha).oven_status, 'Idle')
    })

    test('a write acknowledgement publishes nothing', () => {
        const { ha, thinq } = makeDevice()
        thinq.emit('data', SAMPLE_ACK)
        assert.deepEqual(props(ha), {})
    })

    test('the clock command is the frame proven on the appliance', () => {
        // 14:53 was sent on 2026-12-16 with the display in each format; it showed the time and kept the format.
        assert.equal(hex(DUT.clockCommand(14, 53)), 'F043210E0E35808080808080808080FF80')
    })

    test('start() queries status and sets the clock; Sync Clock sends it again', () => {
        mock.timers.enable({ apis: ['Date', 'setTimeout'], now: new Date(2026, 11, 7, 18, 49, 30) })
        try {
            const { thinq, dev } = makeDevice()
            dev.start()
            assert.equal(
                hex(thinq.outbox[0]),
                'AA28F0ED114101000000181A1017181C272E2F33505356595C00000000000000000000000000A1BB',
            )
            assert.equal(hex(thinq.outbox[1]), 'AA15F043210E1231808080808080808080FF8036BB')

            dev.setProperty('clock_sync', 'PRESS')
            assert.equal(thinq.outbox.length, 3)

            // the daily sync at 03:05 the next morning
            mock.timers.tick((8 * 60 + 15) * 60 * 1000 + 30 * 1000)
            assert.equal(thinq.outbox.length, 4)
            assert.equal(hex(thinq.outbox[3]).slice(12, 16), '0305')
            dev.drop()
        } finally {
            mock.timers.reset()
        }
    })

    test('the daily sync follows the wall clock', () => {
        const next = DUT.nextDailySync(new Date(2026, 2, 7, 12, 0))
        assert.equal(next.getHours(), 3)
        assert.equal(next.getMinutes(), 5)
        assert.equal(next.getDate(), 8)
        // already past 03:05: tomorrow
        assert.equal(DUT.nextDailySync(new Date(2026, 2, 8, 3, 5)).getDate(), 9)
    })
})
