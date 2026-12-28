import DhumDevice from './dhum_common'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import * as TLV from '@/util/tlv'
import { Enum } from '@/util/enum'

/** Entering these modes resets fan speed to low (high remains user-selectable). */
const SILENT_MODES = new Set([2, 19])

/**
 * Each mode answers under two codes — the low one the unit reports, the 16-higher one it is set
 * with — so both read back as the same label and writes always take the 17..21 form.
 */
const MODES = Enum.of({
    Smart: [17, 0],
    Jet: [18, 1],
    Silent: [19, 2],
    Spot: [20, 4],
    Laundry: [21, 5],
})

const FAN_SPEEDS = Enum.of({
    low: 2,
    high: 6,
})

/**
 * Per-mode fan capability table resent with every fan-speed write.
 *
 * The panel/device does not treat fan speed as a single global value alone: a write of
 * 0x1fa must be accompanied by a repeating 3-tuple capability declaration:
 *   0x2d7 = operating-mode id
 *   0x2d8 = 0 (always observed)
 *   0x2d9 = fan speed that mode should run at (2 = low, 6 = high)
 *
 * Most modes accept the requested fan speed. Laundry is fixed at high — that is a
 * property of the mode, not a special-case in the write path. Mode 22 appears in the
 * on-wire table on observed units but is not exposed in the ThinQ app / HA modes list.
 *
 * This is a capability declaration, not device state: it must not be stored in
 * raw_clip_state (those tags are not globally unique — they repeat once per mode row).
 */
type ModeFanCap = {
    mode: number
    /** When set, 0x2d9 is always this value; otherwise it follows the requested fan. */
    fixedFan?: 2 | 6
}

const MODE_FAN_CAPS: readonly ModeFanCap[] = [
    { mode: 17 }, // Smart
    { mode: 18 }, // Jet
    { mode: 20 }, // Spot
    { mode: 21, fixedFan: 6 }, // Laundry — high fan only
    { mode: 22 }, // present on-wire; not exposed in app
]

/**
 * LG Dehumidifier DHUM_056905_WW (e.g. models using 056905 platform, deviceType 403)
 */
export default class Device extends DhumDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { modes: MODES, fanSpeeds: FAN_SPEEDS, silentModes: SILENT_MODES, sleepTimerHours: 9 })
    }

    /**
     * Build the fan-speed write payload: requested speed (0x1fa) plus MODE_FAN_CAPS rows.
     * Equivalent expanded form for fan=2:
     *   0x1fa=2,
     *   modeFan(17, 2), modeFan(18, 2), modeFan(20, 2),
     *   modeFan(21, 6), // Laundry always high
     *   modeFan(22, 2)
     */
    private buildFanSpeedTlvs(fan: number): TLV.TLV[] {
        const modeFanRow = (mode: number, fanSpeed: number): TLV.TLV[] => [
            { t: 0x2d7, v: mode },
            { t: 0x2d8, v: 0 },
            { t: 0x2d9, v: fanSpeed },
        ]

        const tlvs: TLV.TLV[] = [{ t: 0x1fa, v: fan }]
        for (const { mode, fixedFan } of MODE_FAN_CAPS) {
            tlvs.push(...modeFanRow(mode, fixedFan ?? fan))
        }

        // Only the actual fan setpoint is device state; mode rows are a capability declaration.
        this.raw_clip_state[0x1fa] = fan
        return tlvs
    }

    sendFanSpeedTlvs(fan: number) {
        this.send([1, 1, 2, 1, 1], this.buildFanSpeedTlvs(fan))
        return false
    }
}
