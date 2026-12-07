// Value tables shared by the air conditioner drivers. The codes are the same in every AC modelJSON
// and in the ThinQ1 RAC's status JSON.
import { Enum } from '@/util/enum'

// airState.opMode codes (OP_MODE, 0x1f9)
export const OP_MODES = {
    COOL: 0,
    DRY: 1,
    FAN: 2,
    AI: 3,
    HEAT: 4,
    AIRCLEAN: 5,
    AUTO: 6, // called ACO in modelJSON
    AROMA: 7,
    ENERGY_SAVING: 8,
    CLEANING: 9,
    /*
     * Mode reported by units with AC_RAC_AIRCLEAN_ONLY (0x2d2 bit 5, e.g. H09S1DA) after "Air Purify" is
     * started from off (remote: Mode 3 s, or 0x20f=1 written while off). It behaves like Fan mode with air
     * purify on - same fan speed, compressor off, same power - so it is shown as fan_only. The opMode 5
     * listed in the modelJSON is ignored by these units.
     */
    PURIFY_ONLY: 46,
} as const

export const MODES = Enum.of({
    cool: OP_MODES.COOL,
    dry: OP_MODES.DRY,
    fan_only: OP_MODES.FAN,
    heat: OP_MODES.HEAT,
    auto: OP_MODES.AUTO,
})

/**
 * HA's `climate` action vocabulary, keyed by the same mode codes as MODES — but it is not MODES:
 * HA calls the action 'cooling' where it calls the mode 'cool'. Auto is absent because the
 * running sub-mode cannot be read out of the unit; see updateClimateAction.
 */
export const ACTIONS = Enum.of({
    cooling: OP_MODES.COOL,
    drying: OP_MODES.DRY,
    fan: OP_MODES.FAN,
    heating: OP_MODES.HEAT,
})

// Labels follow LG's airState.windStrength names (2 LOW, 3 LOW_MID, 4 MID, 5 MID_HIGH, 6 HIGH, 7 POWER).
// 1 is SLOW_LOW, shown as "Super low" by the ThinQ app (for a cassette); 8 is NATURE in the modelJSON,
// shown as "Auto".
export const FAN_MODES = Enum.of({
    'super-low': 1,
    low: 2,
    'low-medium': 3,
    medium: 4,
    'medium-high': 5,
    high: 6,
    power: 7,
    auto: 8,
})

// Entry form rather than Enum.of: this order is the order HA lists the swing modes in, and an object
// literal would sort the numbered ones ahead of 'on'/'off'.
export const SWING_MODES = new Enum([
    ['1', 1],
    ['2', 2],
    ['3', 3],
    ['4', 4],
    ['5', 5],
    ['6', 6],
    ['on', 100],
    ['off', 0],
])

export const SWING_H_MODES = new Enum([
    ['1', 1],
    ['2', 2],
    ['3', 3],
    ['4', 4],
    ['5', 5],
    ['1-3', 13],
    ['3-5', 35],
    ['on', 100],
    ['off', 0],
])

// Units without vane positions: swing on or off, either direction. 100 is the full swing of the
// position tables above, and what the POT handler wrote before; unconfirmed on these units.
export const SWING_ON_OFF_MODES = new Enum([
    ['on', 100],
    ['off', 0],
])

// ENERGY_SAVE on units with ACTIVE_ENERGY_CONTROL: power limit in percent, 0 = off.
// On other units the same tag is the boolean "energy saving".
export const ENERGY_LIMITS = Enum.of({
    off: 0,
    '80%': 80,
    '60%': 60,
    '40%': 40,
})

// AUTODRY_FAN speed, same codes as FAN_MODES. The supported subset is advertised in CAPS_AUTODRY_FAN_MODES.
export const AUTODRY_FAN_MODES = Enum.of({
    low: 2,
    medium: 4,
    high: 6,
})
