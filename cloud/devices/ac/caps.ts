// Converts the AC caps reply TLV entries into named capabilities.
// The field names are the modelJSON's support.* keys; the bits of each field are named in tags.ts.
import type { Enum } from '@/util/enum'
import * as T from './tags'

/** Raw caps values as the unit sends them, tag -> value. */
export type RawCaps = Record<number, number>

/** The caps bits (bit n = code n) of the given labels, e.g. bits(MODES, 'cool', 'dry'). */
export function bits<L extends string>(table: Enum<L>, ...labels: L[]) {
    return codeBits(
        ...labels.map((label) => {
            const code = table.unmap(label)
            if (code === undefined) throw new Error(`unknown label ${label}`)
            return code
        }),
    )
}

/** The caps bits of the given codes. */
export function codeBits(...codes: number[]) {
    return codes.reduce((mask, code) => mask | (1 << code), 0)
}

/** The codes whose bits are set, ascending. */
export function codesOf(mask: number) {
    const codes: number[] = []
    for (let code = 0; code < 32; code++) if (mask & (1 << code)) codes.push(code)
    return codes
}

// Tags on which 0 is "not reported" rather than a real answer: a unit cannot have zero modes or fan
// speeds, nor a setpoint limit of 0 °C. On the feature bitmasks 0 means "no features" and is kept.
const ZERO_IS_MISSING = new Set([
    T.CAPS_OP_MODES,
    T.CAPS_FAN_MODES,
    T.CAPS_TEMP_MIN_COOL,
    T.CAPS_TEMP_MAX_COOL,
    T.CAPS_TEMP_MIN_HEAT,
    T.CAPS_TEMP_MAX_HEAT,
    T.CAPS_TEMP_MIN_2EB,
    T.CAPS_TEMP_MAX_2EC,
])

/** The reported caps without the tags whose value means "not reported". */
const withoutMissing = (caps: RawCaps): RawCaps =>
    Object.fromEntries(Object.entries(caps).filter(([tag, v]) => !(v === 0 && ZERO_IS_MISSING.has(Number(tag)))))

/** A setpoint range, °C. */
export type TempRange = [min: number, max: number]

export class ACCaps {
    /** support.airState.opMode: the OP_MODE codes the unit has, ascending */
    readonly modes: number[]
    /** support.airState.windStrength: the WIND_STRENGTH codes the unit has, ascending */
    readonly fans: number[]
    /** support.racMode, from 0x2cc, or from 0x2cb when 0x2cc is 0 or absent (the split is per unit) */
    readonly racMode: number
    readonly racSubMode: number
    readonly reserve: number
    readonly accumMode: number
    readonly display: number
    /** support.airState.wMode */
    readonly wMode: number
    readonly racModeExt: number
    readonly racModeExt2: number
    readonly sacSubMode: number
    readonly commonFunc: number
    readonly airPolution: number
    readonly mFilter: number
    /** the AUTODRY_FAN codes the unit has, ascending */
    readonly autoDryFans: number[]
    readonly eepromChecksum: number | undefined
    /** setpoint limits per mode; `other` is 0x2eb/0x2ec, whose mode is unknown */
    readonly tempLimits: { cool?: TempRange; heat?: TempRange; other?: TempRange }

    /** `raw`: the merged caps, see decode(). */
    constructor(readonly raw: RawCaps) {
        const num = (tag: number) => raw[tag] ?? 0
        this.modes = codesOf(num(T.CAPS_OP_MODES))
        this.fans = codesOf(num(T.CAPS_FAN_MODES))
        this.racMode = num(T.CAPS_RAC_MODE) || num(T.CAPS_RAC_MODE_ALT)
        this.racSubMode = num(T.CAPS_RAC_SUBMODE)
        this.reserve = num(T.CAPS_RESERVE)
        this.accumMode = num(T.CAPS_ACCUM_MODE)
        this.display = num(T.CAPS_DISPLAY)
        this.wMode = num(T.CAPS_WMODE)
        this.racModeExt = num(T.CAPS_RAC_MODE_EXT)
        this.racModeExt2 = num(T.CAPS_RAC_MODE_EXT2)
        this.sacSubMode = num(T.CAPS_SAC_SUBMODE)
        this.commonFunc = num(T.CAPS_COMMON_FUNC)
        this.airPolution = num(T.CAPS_AIR_POLUTION)
        this.mFilter = num(T.CAPS_MFILTER)
        this.autoDryFans = codesOf(num(T.CAPS_AUTODRY_FAN_MODES))
        this.eepromChecksum = raw[T.CAPS_EEPROM_CHECKSUM]

        // half-degrees; a range needs both ends
        const range = (min: number, max: number): TempRange | undefined =>
            raw[min] && raw[max] ? [raw[min] / 2, raw[max] / 2] : undefined
        this.tempLimits = {
            cool: range(T.CAPS_TEMP_MIN_COOL, T.CAPS_TEMP_MAX_COOL),
            heat: range(T.CAPS_TEMP_MIN_HEAT, T.CAPS_TEMP_MAX_HEAT),
            other: range(T.CAPS_TEMP_MIN_2EB, T.CAPS_TEMP_MAX_2EC),
        }
    }

    /**
     * The reported caps, each missing tag filled from `fallback` (per tag, never the whole reply), then
     * `override` replacing whatever the unit said.
     */
    static decode(reported: RawCaps, fallback: RawCaps = {}, override: RawCaps = {}) {
        return new ACCaps({ ...fallback, ...withoutMissing(reported), ...override })
    }

    /** Whether any of the `mask` bits is set in the field. */
    has(field: BitField, mask: number) {
        return (this[field] & mask) !== 0
    }

    /** The setpoint range over all modes, if the unit reports any limits. */
    get tempRange(): TempRange | undefined {
        const ranges = Object.values(this.tempLimits).filter((r) => r !== undefined)
        if (!ranges.length) return undefined
        return [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))]
    }
}

export type BitField = {
    [K in keyof ACCaps]: ACCaps[K] extends number ? (K extends 'eepromChecksum' ? never : K) : never
}[keyof ACCaps]
