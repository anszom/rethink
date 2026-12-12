// Base for the ThinQ2 TLV air conditioners: the climate entity and the init sequence. Models differ
// by their ACProfile, and by overriding addClimateFields() and addFeatures().
import TLVDevice from '../tlv_device'
import { Device as Thinq2Device } from '../../thinq2/device'
import { DeviceDiscovery, type Connection } from '../../homeassistant'
import { type Metadata } from '../../thinq'
import { allowExtendedType } from '@/util/casting'
import * as TLV from '@/util/tlv'
import HADevice from '../base'
import { ACTIONS, FAN_MODES, MODES, OP_MODES } from './enums'
import * as T from './tags'
import { climateComponent } from './climate'
import { ACCaps, bits, type RawCaps } from './caps'
import { FeatureDescriptions, StateGate, type Requirement } from '../feature_info'
import { swing } from './features/swing'
import { jet } from './features/jet'
import { timers } from './features/timers'
import { autodry } from './features/autodry'
import { energyMeter, powerMeter } from './features/power_meter'
import { diagnostics } from './features/diagnostics'
import { mFilter } from './features/filter_mfilter'
import { airclean } from './features/airclean'
import { energy } from './features/energy'
import { humidity } from './features/humidity'
import { comfort } from './features/comfort'
import { windowDetection } from './features/window_detection'
import { beep } from './features/beep'
import { goodsleep } from './features/goodsleep'
import { energySaver } from './features/energy_saver'
import { aiMode } from './features/ai_mode'

const { COOL, DRY, HEAT, AUTO, AI, FAN, PURIFY_ONLY, ENERGY_SAVING } = OP_MODES

export type ACProfile = {
    /** setpoint step, °C */
    tempStep: number
    /** raw caps values, used only for the tags the unit does not report (see mergeCaps) */
    fallbackCaps?: RawCaps
    /** raw caps values that replace what the unit reports; cite the evidence */
    overrideCaps?: RawCaps
    /** the sleep timer's maximum, h, where the caps bits do not give the ThinQ app's (see timers.ts) */
    sleepTimerHours?: number
}

/**
 * Fallbacks of every model, under the profile's own: what the ACs offered before the caps were read.
 * No unit seen so far lacks the mode and fan lists; older RAC firmware lacks the setpoint limits.
 */
export const DEFAULT_FALLBACK_CAPS: RawCaps = {
    [T.CAPS_OP_MODES]: bits(MODES, ...MODES.options),
    [T.CAPS_FAN_MODES]: bits(FAN_MODES, 'low', 'low-medium', 'medium', 'medium-high', 'high', 'auto'),
    [T.CAPS_TEMP_MIN_COOL]: 18 * 2,
    [T.CAPS_TEMP_MAX_COOL]: 30 * 2,
}

/**
 * Adds a feature's entities and fields (modeGate fields for those bound to the mode). Checks dev.caps
 * itself and adds nothing if the unit lacks the feature.
 */
export type ACFeature = (dev: ACDevice, config: DeviceDiscovery) => void

// Applied to every model, see addFeatures. From humidity on, the features of newer indoor units
// (verified on H09S1D, firmware 0x55703), with requirements and descriptions per its owner's manual
// (MFL72096416, wall mounted, 2024).
//
// Absence detection (miscFuncState.absencePowerSaving / absenceDetectionTime, 0x1f0 / 0x1ef) is not
// exposed: it needs the human detecting (radar) sensor, which units like the H09S1DA (modelJSON
// support.vision = NON) lack, although they accept and report the values.
export const DEFAULT_FEATURES: ACFeature[] = [
    aiMode,
    energySaver,
    swing,
    jet,
    airclean,
    energy,
    timers,
    autodry,
    powerMeter,
    energyMeter,
    diagnostics,
    mFilter,
    humidity,
    comfort,
    windowDetection,
    beep,
    goodsleep,
]

// the operating mode, or off
export type ModeState = number | 'off'

export default class ACDevice extends TLVDevice {
    meta: Metadata
    profile: ACProfile
    deviceName: string
    // decoded from the caps reply, see capabilityReceived
    caps!: ACCaps
    initialValuesReceived: boolean = false
    modePrev?: string
    tlvBlacklistDisableTimer: ReturnType<typeof setTimeout> | undefined
    increasedQueryIntervalTimeout: ReturnType<typeof setTimeout> | undefined
    // manual-derived description per entity
    descriptions = new FeatureDescriptions()
    // entities that need the AC on, or in some modes
    modeGate = new StateGate<ModeState>(this, () => {
        if (!this.getPowerTLV()) return 'off'
        // PURIFY_ONLY counts as fan mode. ENERGY_SAVING stays apart from cool: no unit with it has a
        // cool-only feature to tell whether they work in it.
        return this.getModeTLV() === PURIFY_ONLY ? FAN : this.getModeTLV()
    })

    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        meta: Metadata,
        profile: ACProfile,
        name: string = 'LG Air Conditioner',
    ) {
        super(HA, thinq)
        this.meta = meta
        this.profile = profile
        this.deviceName = name
    }

    processTLV(tlvArray: TLV.TLV[]) {
        super.processTLV(tlvArray)
        // once per report: power and mode often arrive together
        this.modeGate.update()
    }

    // AC switched on, and (optionally) in one of the given modes
    runningIn(text: string, modes?: number[]): Requirement<ModeState> {
        return { text, allows: (state) => state !== 'off' && (!modes || modes.includes(state)) }
    }

    describeFeature(config: DeviceDiscovery, name: string, description: string, req?: Requirement<ModeState>) {
        this.descriptions.add(config, name, description, req?.text)
        if (req) this.modeGate.gate(config, name, req)
    }

    drop() {
        if (this.tlvBlacklistDisableTimer != undefined) {
            clearTimeout(this.tlvBlacklistDisableTimer)
            this.tlvBlacklistDisableTimer = undefined
        }

        if (this.increasedQueryIntervalTimeout != undefined) {
            clearTimeout(this.increasedQueryIntervalTimeout)
            this.increasedQueryIntervalTimeout = undefined
        }

        super.drop()
    }

    capabilityReceived(tlvArray: TLV.TLV[]) {
        this.caps = ACCaps.decode(
            Object.fromEntries(tlvArray.map(({ t, v }) => [t, v])),
            { ...DEFAULT_FALLBACK_CAPS, ...this.profile.fallbackCaps },
            this.profile.overrideCaps,
        )
    }

    isCapsResponse(tlvArray: TLV.TLV[]) {
        /* eeprom checksum, or firmware version: some units (S3NW18TZXBA) don't report the checksum */
        return tlvArray.some(({ t }) => t === T.CAPS_EEPROM_CHECKSUM || t == T.CAPS_FIRMWARE_VERSION)
    }

    isValuesResponse(tlvArray: TLV.TLV[]) {
        return tlvArray.length >= 10 && tlvArray.some(({ t }) => t === T.POWER)
    }

    valuesReceived() {
        if (this.initialValuesReceived) return
        this.initialValuesReceived = true

        // we want to be informed about all TLV changes - set an empty blacklist
        this.send_custom('setMaskingInfo', 0, { blacklist_tlv: '1200' })

        // give modem some time to process the command before continuing
        this.tlvBlacklistDisableTimer = setTimeout(() => {
            this.tlvBlacklistDisableTimer = undefined
            this.initialValuesReady()
        }, 500)
    }

    /** Caps and values are in; a subclass may gather more before calling makeConfig(). */
    initialValuesReady() {
        this.makeConfig()
    }

    makeConfig() {
        const config: DeviceDiscovery = allowExtendedType({
            ...HADevice.config(this.meta, { name: this.deviceName }),
            components: {
                climate: {
                    ...climateComponent({
                        topicPrefix: '$this/climate-',
                        // the advertised modes that have an HA mode. AIRCLEAN has none; ENERGY_SAVING shows as cool
                        // and AI as auto, see features/energy_saver.ts and features/ai_mode.ts
                        modes: ['off', ...MODES.options.filter((mode) => this.caps.modes.includes(MODES.unmap(mode)!))],
                        // the advertised fan speeds that FAN_MODES has an entry for. LOW_MID and MID_HIGH
                        // are listed whenever advertised, although the ThinQ app has been seen hiding them
                        // on a RAC.
                        fans: FAN_MODES.options.filter((fan) => this.caps.fans.includes(FAN_MODES.unmap(fan)!)),
                        step: this.profile.tempStep,
                        precision: this.profile.tempStep,
                        // DEFAULT_FALLBACK_CAPS always provides the cool range
                        range: this.caps.tempRange!,
                    }),
                    action_topic: '$this/climate-action',
                },
            },
        })

        this.addClimateFields(config)
        this.addFeatures(config)
        this.addClimateAction(config)

        this.setConfig(config)
        this.descriptions.publish(this)
        this.modeGate.publishAvailability()

        this.query()
    }

    /** The core climate fields. An override calls super, then adjusts fields_by_id[...]. */
    addClimateFields(config: DeviceDiscovery) {
        this.addField(config, {
            id: T.TEMP_CURRENT,
            name: 'current_temperature',
            comp: 'climate',
            state_topic: 'topic',
            writable: false,
            read_xform: (raw) => raw / 2,
        })
        this.addField(config, {
            id: T.POWER,
            name: 'power',
            comp: 'climate',
            readable: false,
            write_xform: (val) => (val === 'ON' ? 1 : 0),
            /*  POWER is not necessary for ON but does not seem to hurt either */
            write_attach: (raw) => (raw ? [T.OP_MODE, T.WIND_STRENGTH, T.TEMP_TARGET] : []),
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
            read_callback: (val) => {
                /*
                 * Update 'mode' instead.
                 *
                 * This means that a power state change also counts as a mode
                 * change, since mode switches between 'off' and the actual
                 * set mode.
                 */
                this.processKeyValue(T.OP_MODE, this.raw_clip_state[T.OP_MODE])
                return false
            },
        })

        this.addField(config, {
            id: T.OP_MODE,
            name: 'mode',
            comp: 'climate',
            read_xform: (raw) => {
                if (this.getPowerTLV() === 0) return 'off'
                // behaves like fan mode with air purify on
                if (raw === PURIFY_ONLY) return 'fan_only'
                // a cooling mode, told apart by the preset, see features/energy_saver.ts
                if (raw === ENERGY_SAVING) return 'cool'
                return MODES.map(raw)
            },
            read_callback: (val) => {
                if (typeof val !== 'string') return true
                // fan <-> PURIFY_ONLY and cool <-> ENERGY_SAVING are not changes here; nothing needs to tell
                // them apart
                if (this.modePrev !== val) this.updateClimateAction()
                this.modePrev = val
                return true
            },
            write_xform: (val) => {
                if (val === 'off') {
                    // Call function power with value OFF
                    this.setProperty('climate-power', 'OFF')
                    return null
                }
                const mode = MODES.unmap(val)
                // a mode write also switches the unit on, see write_attach
                if (mode !== undefined) this.raw_clip_state[T.POWER] = 1
                return mode
            },
            // most models need POWER to switch on with a mode write; harmless on those that don't
            write_attach: [T.POWER, T.WIND_STRENGTH, T.TEMP_TARGET],
        })

        this.addField(config, {
            id: T.WIND_STRENGTH,
            name: 'fan_mode',
            comp: 'climate',
            read_xform: (raw) => FAN_MODES.map(raw),
            write_xform: (val) => FAN_MODES.unmap(val),
            write_attach: [T.OP_MODE, T.TEMP_TARGET],
        })

        this.addField(config, {
            id: T.TEMP_TARGET,
            name: 'temperature',
            comp: 'climate',
            read_xform: (raw) => raw / 2,
            write_xform: (val) => Math.round(Number(val) * 2),
            write_attach: [T.OP_MODE, T.WIND_STRENGTH],
        })
    }

    /**
     * The features: the caps-gated set every model gets, then those the caps cannot gate, added by an
     * override (which calls super).
     */
    addFeatures(config: DeviceDiscovery) {
        for (const feature of DEFAULT_FEATURES) feature(this, config)
    }

    addClimateAction(config: DeviceDiscovery) {
        const iduRunning = this.getIDUActionRunningTLVNum()
        if (iduRunning != null) {
            this.addField(
                config,
                {
                    id: iduRunning,
                    name: 'action',
                    comp: 'climate',
                    read_callback: (val) => {
                        this.updateClimateAction()
                        return false
                    },
                },
                false,
            )
        }
        // also updated on each mode change, see the OP_MODE field
    }

    updateClimateAction() {
        // also updates query interval
        const modeTLV = this.getBaseModeTLV()

        let iduRunning = true
        const iduRunningTLVNum = this.getIDUActionRunningTLVNum()
        if (iduRunningTLVNum != null) {
            iduRunning = this.raw_clip_state[iduRunningTLVNum] !== 0
        }

        let action: string | undefined = undefined
        let increaseQueryInterval = false
        if (this.getPowerTLV() === 0) {
            action = 'off'
        } else if (
            (modeTLV === COOL || modeTLV === DRY || modeTLV === HEAT || modeTLV === AUTO || modeTLV === AI) &&
            !iduRunning
        ) {
            action = 'idle'
        } else if (modeTLV === AUTO || modeTLV === AI) {
            // TODO: figure out how to detect the actual running mode in Auto
            // For now, clear the reported action.
            action = 'None'
            increaseQueryInterval = true // assume it is running
        } else {
            action = ACTIONS.map(modeTLV)
            increaseQueryInterval = action != null && action !== 'fan'
        }

        if (action != null) this.publishProperty('climate-action', action)
        this.updateQueryInterval(increaseQueryInterval)
    }

    updateQueryInterval(increaseQueryInterval: boolean) {
        if (increaseQueryInterval) {
            if (this.increasedQueryIntervalTimeout != undefined) {
                clearTimeout(this.increasedQueryIntervalTimeout)
                this.increasedQueryIntervalTimeout = undefined
            }

            /*
             * When in one of active modes update more frequently
             * since parameters can change rapidly:
             * every a bit less than half a minute.
             *
             * This matches the observed ODU parameter recalculation intervals:
             * compressor Hz - every 30 seconds,
             * EEV openings - every 30 seconds during transient periods.
             */
            this.setQueryInterval((30 - 2) * 1000)
        } else if (this.increasedQueryIntervalTimeout == null) {
            /*
             * Reset to the default interval after 15 minutes,
             * hopefully things returned to steady idle state by this time.
             */
            this.increasedQueryIntervalTimeout = setTimeout(
                () => {
                    this.increasedQueryIntervalTimeout = undefined
                    this.setQueryInterval()
                },
                15 * 60 * 1000,
            )
        }
    }

    getPowerTLV() {
        return this.raw_clip_state[T.POWER]
    }

    getModeTLV() {
        return this.raw_clip_state[T.OP_MODE]
    }

    /** The mode, with the variants of another mode (PURIFY_ONLY, ENERGY_SAVING) as that mode. */
    getBaseModeTLV() {
        const mode = this.getModeTLV()
        // fan and purifier only, the compressor is off
        if (mode === PURIFY_ONLY) return FAN
        if (mode === ENERGY_SAVING) return COOL
        return mode
    }

    /** Writes an operating mode as the mode field does, so it also switches the unit on. */
    writeMode(mode: number) {
        this.raw_clip_state[T.POWER] = 1
        this.writeField(this.fields_by_id[T.OP_MODE], mode)
    }

    getIDUActionRunningTLVNum() {
        if (this.raw_clip_state[T.IDU_THERMO_ON] != null) {
            return T.IDU_THERMO_ON
        }
        if (this.raw_clip_state[T.IDU_RUNNING_ALT] != null) {
            return T.IDU_RUNNING_ALT
        }

        return undefined
    }
}
