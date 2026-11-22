import TLVDevice from './tlv_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { ClimateComponent, ComponentInfo, DeviceDiscovery, tombstone, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import * as TLV from '@/util/tlv'
import { racAirTemp, racPipeTemp } from './ac/ac_tables'
import HADevice from './base'
import {
    ACTIONS,
    AUTODRY_FAN_MODES,
    ENERGY_LIMITS,
    FAN_MODES,
    MODES,
    OP_MODES,
    SWING_H_MODES,
    SWING_MODES,
} from './ac/enums'
import * as T from './ac/tags'
import {
    addConfigSwitchField,
    addOptionalSensorField,
    addOptionalSensorTempField,
    addSelectField,
    addTimerField,
    tempLimit,
} from './ac/tlv_entities'
import { FeatureDescriptions, StateGate, type Requirement } from './feature_info'

const { COOL, DRY, FAN, HEAT, AUTO, PURIFY_ONLY } = OP_MODES

// DISPLAY_LIGHT (0x21f) is not shown in the official ThinQ app and is present on multiple RAC
// variants, but its polarity and writability differ between indoor units. Only
// expose it for hardware revisions verified to both report and accept the value
// with this polarity.
//
// Contributors: feel free to make single-line PR's to extend this list. The whole
// unit testing ceremony would be overkill here.
//
// EEPROM checksum -> the value that means "display on"
const DISPLAY_LIGHT_EEPROM_CHECKSUMS = new Map([
    [0x4e88, 1], // S4NW12JA31A, firmware 0x690441: 0=off, 1=on
    [0x551d, 1], // AP09RK, firmware 0x690474: 0=off, 1=on
    [0x4c19, 1], // S3NM07AA1MA, firmware  0x690457: 0=off, 1=on
    [0x4f58, 1], // S4NW24K231E, firmware 0x516701: 0=off, 1=on
    [0x4e95, 1], // firmware 0x690464: 0=off, 1=on
    [0x4eb9, 0], // H09S1D, firmware 0x55703: 0=on, 1=off (as the ThinQ app shows it)
    [0x5449, 0], // US-Q19MWZE, firmware 0x885631: 0=on, 1=off
    [0x4aba, 0], // firmware 0x885612: 0=on, 1=off
    [0x4d06, 0], // firmware 0x885612: 0=on, 1=off
    [0x4fe8, 0], // VM182C9.NKP11, firmware 0x885605: 0=on, 1=off
])

// Negative cases: these versions don't support writing the light value
// 0x4dda / 0x690409
// 0x4d81 / 0x690409
// 0x4dfa / 0x690457
// 0x4d87 / 0x690409 (DC12RT)

type PowerModeChangeHook = () => void
// the operating mode, or off
type ModeState = number | 'off'
type CheckMode = (arg: number) => boolean
export default class Device extends TLVDevice {
    meta: Metadata
    initialValuesReceived: boolean = false
    powerChangeHooks: PowerModeChangeHook[] = []
    powerStatePrev?: boolean
    modeChangeHooks: PowerModeChangeHook[] = []
    modePrev?: string
    airClean: boolean | undefined
    jetMode: boolean | undefined
    energySave: boolean | undefined
    tlvBlacklistDisableTimer: ReturnType<typeof setTimeout> | undefined
    increasedQueryIntervalTimeout: ReturnType<typeof setTimeout> | undefined
    filterUsedTime: number = 0
    filterLifeTime: number = 0
    filterChangedDate: number = 0
    filterInitialQueryTimeout: ReturnType<typeof setTimeout> | undefined
    filterQueryTimer: ReturnType<typeof setInterval> | undefined
    filterDoReset: boolean = false
    // manual-derived description per entity
    descriptions = new FeatureDescriptions()
    // entities that need the AC on, or in some modes
    modeGate = new StateGate<ModeState>(this, () => {
        if (!this.getPowerTLV()) return 'off'
        // PURIFY_ONLY counts as fan mode
        return this.getModeTLV() === PURIFY_ONLY ? FAN : this.getModeTLV()
    })

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq)
        this.meta = meta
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

        if (this.filterInitialQueryTimeout != undefined) {
            clearTimeout(this.filterInitialQueryTimeout)
            this.filterInitialQueryTimeout = undefined
        }

        if (this.filterQueryTimer != undefined) {
            clearInterval(this.filterQueryTimer)
            this.filterQueryTimer = undefined
        }

        super.drop()
    }

    processPrivData(cmd: number, buf9: number, data: Buffer) {
        if (cmd == 0x02) this.processFilterData(buf9, data)
    }

    processPrivDataCmdResp(success: boolean, buf1: number, cmd: number, data: Buffer) {
        if (cmd == 0x2) this.processFilterCmdResp(success, data)
    }

    sendFilterQuery() {
        this.sendPrivCommand(0x02, 0x02)
    }

    sendFilterReset() {
        if (!this.filterLifeTime) throw new Error('Filter lifetime not known')

        const now = new Date()
        const date = now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate()

        const buf = Buffer.alloc(4 * 3)
        // yes, it's opposite endianness vs read cmd
        buf.writeUInt32BE(this.filterLifeTime, 1 * 4)
        buf.writeUInt32BE(date, 2 * 4)

        this.log('sending filter reset')
        this.sendPrivCommand(0x02, 0x01, buf)
    }

    isCapsResponse(tlvArray: TLV.TLV[]) {
        return tlvArray.some(({ t, v }) => t === T.CAPS_EEPROM_CHECKSUM)
    }

    isValuesResponse(tlvArray: TLV.TLV[]) {
        return tlvArray.length >= 10 && tlvArray.some(({ t, v }) => t === T.POWER)
    }

    valuesReceived() {
        if (this.initialValuesReceived) return
        this.initialValuesReceived = true

        // we want to be informed about all TLV changes - set an empty blacklist
        this.send_custom('setMaskingInfo', 0, { blacklist_tlv: '1200' })

        // give modem some time to process the command before continuing
        this.tlvBlacklistDisableTimer = setTimeout(() => {
            this.tlvBlacklistDisableTimer = undefined

            if (!(this.raw_clip_state[T.CAPS_MFILTER] & (T.MFILTER_1 | T.MFILTER_200))) {
                // no mFilter, check basic filter management support
                this.initProbeForFilter()
            } else {
                // unsupported mFilter management support
                this.initMakeSetConfig()
            }
        }, 500)
    }

    initProbeForFilter() {
        this.log('sending initial filter data query')
        this.sendFilterQuery()

        this.filterInitialQueryTimeout = setTimeout(() => {
            this.filterInitialQueryTimeout = undefined

            this.log('filter data query timeout, assuming no filter')
            this.initMakeSetConfig()
        }, 5 * 1000)
    }

    processFilterData(buf9: number, data: Buffer) {
        if (data.length < 1 + 3 * 4) {
            this.log('filter data too short:', data.length)
            return
        }

        this.filterUsedTime = data.readUInt32LE(1 + 0 * 4)
        this.filterLifeTime = data.readUInt32LE(1 + 1 * 4)
        this.filterChangedDate = data.readUInt32LE(1 + 2 * 4)

        // if this was the initial filter query the device config is ready now
        if (this.filterInitialQueryTimeout != undefined) {
            this.log('received initial filter data')

            clearTimeout(this.filterInitialQueryTimeout)
            this.filterInitialQueryTimeout = undefined

            this.initMakeSetConfig()
        } else {
            // if this was not the initial query just update the HA values
            this.publishFilterData()
        }

        if (this.filterDoReset) {
            this.filterDoReset = false
            this.sendFilterReset()
        }
    }

    publishFilterData() {
        const changedDate =
            Math.floor(this.filterChangedDate / 10000)
                .toString()
                .padStart(4, '0') +
            '-' +
            (Math.floor(this.filterChangedDate / 100) % 100).toString().padStart(2, '0') +
            '-' +
            (this.filterChangedDate % 100).toString().padStart(2, '0')

        this.publishProperty('filterused', this.filterUsedTime)
        this.publishProperty('filterlife', this.filterLifeTime)
        this.publishProperty('filterchangeddate', changedDate)
    }

    processFilterCmdResp(success: boolean, data: Buffer) {
        if (!success) {
            this.log('filter reset failed')
            return
        }

        this.log('filter reset okay, re-querying')
        this.sendFilterQuery()
    }

    updateClimateAction() {
        // also updates query interval
        const modeTLV = this.getModeTLV()

        let iduRunning = true
        const iduRunningTLVNum = this.getIDUActionRunningTLVNum()
        if (iduRunningTLVNum != null) {
            iduRunning = this.raw_clip_state[iduRunningTLVNum] !== 0
        }

        let action: string | undefined = undefined
        let increaseQueryInterval = false
        if (this.getPowerTLV() === 0) {
            action = 'off'
        } else if (([COOL, DRY, HEAT, AUTO] as number[]).includes(modeTLV) && !iduRunning) {
            action = 'idle'
        } else if (modeTLV === PURIFY_ONLY) {
            // fan and purifier only, the compressor is off
            action = 'fan'
        } else if (modeTLV === AUTO) {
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

    getIDUActionRunningTLVNum() {
        if (this.raw_clip_state[T.IDU_THERMO_ON] != null) {
            return T.IDU_THERMO_ON
        }
        if (this.raw_clip_state[T.IDU_RUNNING_ALT] != null) {
            return T.IDU_RUNNING_ALT
        }

        return undefined
    }

    initMakeSetConfig() {
        const config: DeviceDiscovery & { components: { climate: ClimateComponent } } = allowExtendedType({
            ...HADevice.config(this.meta, { name: 'LG Air Conditioner' }),
            components: {
                climate: {
                    platform: 'climate',
                    unique_id: '$deviceid-climate',
                    name: null,
                    action_topic: '$this/climate-action',
                    temperature_unit: 'C',
                    /* TODO: detect 0.5 C vs 1 C step */
                    temp_step: 0.5,
                    precision: 0.5,
                    min_temp:
                        tempLimit(this, Math.min, [T.CAPS_TEMP_MIN_COOL, T.CAPS_TEMP_MIN_HEAT, T.CAPS_TEMP_MIN_2EB]) ??
                        18,
                    max_temp:
                        tempLimit(this, Math.max, [T.CAPS_TEMP_MAX_COOL, T.CAPS_TEMP_MAX_HEAT, T.CAPS_TEMP_MAX_2EC]) ??
                        30,
                    /* TODO: get from CAPS_FAN_MODES */
                    fan_modes: FAN_MODES.options,
                    /* TODO: get allowed op modes from CAPS_OP_MODES */
                } satisfies ClimateComponent,
            },
        })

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
                 * This means that power state change will effectively also
                 * call mode change hooks since mode will switch between 'off'
                 * and the actual set mode.
                 */
                this.processKeyValue(T.OP_MODE, this.raw_clip_state[T.OP_MODE])

                /*
                 * Call these hooks only after updating 'mode' in case
                 * they depend on it being correctly set.
                 */
                const powerState = val === 'ON'
                if (this.powerStatePrev !== powerState) for (const hook of this.powerChangeHooks) hook()
                this.powerStatePrev = powerState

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
                return MODES.map(raw)
            },
            read_callback: (val) => {
                if (typeof val !== 'string') return true
                // fan <-> PURIFY_ONLY is not a change here; nothing needs to tell them apart
                if (this.modePrev !== val) for (const hook of this.modeChangeHooks) hook()
                this.modePrev = val
                return true
            },
            write_xform: (val) => {
                if (val === 'off') {
                    // Call function power with value OFF
                    this.setProperty('climate-power', 'OFF')
                    return null
                }
                return MODES.unmap(val)
            },
            write_attach: [T.WIND_STRENGTH, T.TEMP_TARGET],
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

        const subMode = this.raw_clip_state[T.CAPS_RAC_SUBMODE]
        if (subMode & T.RAC_SUBMODE_SWING_V) {
            config['components']['climate']['swing_modes'] = SWING_MODES.options
            this.addField(config, {
                id: T.SWING_V,
                name: 'swing_mode',
                comp: 'climate',
                read_xform: (raw) => SWING_MODES.map(raw),
                write_xform: (val) => SWING_MODES.unmap(val),
            })
        }

        if (subMode & T.RAC_SUBMODE_SWING_H) {
            config['components']['climate']['swing_horizontal_modes'] = SWING_H_MODES.options
            this.addField(config, {
                id: T.SWING_H,
                name: 'swing_horizontal_mode',
                comp: 'climate',
                read_xform: (raw) => SWING_H_MODES.map(raw),
                write_xform: (val) => SWING_H_MODES.unmap(val),
            })
        }

        addOptionalSensorField(this, config, T.ERROR_CODE, 'error', 'Error code', 'mdi:alert')
        addOptionalSensorField(
            this,
            config,
            T.CAPACITY,
            'capacity',
            'Capacity nominal',
            undefined,
            {
                device_class: 'power',
                unit_of_measurement: 'kW',
                suggested_display_precision: 1,
            },
            (raw) => (raw !== 0 ? Math.round(raw * 0.293 * 10) / 10 : undefined),
        ) // raw is in kBTU / hour

        /*
         * Whether the IDU will report its EEV opening correctly during its
         * active operation is highly inconsistent between IDUs.
         * For example, from two Standard2 IDUs with 0x690409 software version
         * connected to common ODU one IDU works as expected while the other
         * one reports the EEV opening value of the other Standard2 IDU (?).
         * This may be an ODU firmware bug. On the other hand, another Deluxe
         * IDU connected to the same ODU always reports correct EEV values.
         * None of tested IDUs seem to usually notify by itself when this value changes.
         */
        addOptionalSensorField(this, config, T.EEV, 'eev', 'EEV opening', 'mdi:valve', {
            state_class: 'measurement',
            suggested_display_precision: 0,
        })

        /*
         * IDUs send notifications about the updates of the temperatures below
         * at their own pace, sometimes in clusters with other attributes.
         * Deluxe IDUs send notifications noticeably more often than Standard2 IDUs.
         *
         * Pipe temps are sometimes reported as 0 (-100 C) for a moment after a shutdown.
         * Make sure to filter out such updates.
         */
        addOptionalSensorTempField(
            this,
            config,
            T.PIPE_IN_TEMP,
            'pipeintemp',
            'Pipe liquid temperature',
            'mdi:pipe',
            (raw) => racPipeTemp[255 - raw],
        )
        addOptionalSensorTempField(
            this,
            config,
            T.PIPE_OUT_TEMP,
            'pipeouttemp',
            'Pipe gas temperature',
            'mdi:pipe',
            (raw) => racPipeTemp[255 - raw],
        )

        addOptionalSensorTempField(
            this,
            config,
            T.ODU_HEX_TEMP,
            'oduhextemp',
            'ODU HEX temperature', // "HEX" = "heat exchanger"
            'mdi:heating-coil',
            (raw) => racPipeTemp[255 - raw],
        )
        addOptionalSensorTempField(
            this,
            config,
            T.ODU_AIR_TEMP,
            'oduairtemp',
            'ODU air temperature',
            'mdi:thermometer-lines',
            (raw) => racAirTemp[255 - raw],
        )

        /*
         * [ 0x22a, 0x32f ] - ODU compressor Hz
         * Standard2 IDUs even notify about the former
         * tag changes.
         *
         * But the value seems to be capped at 15 Hz
         * regardless of the actual compressor speed,
         * which makes it of limited usability.
         */

        // 0x2fb is the target fan RPM, while this is the current RPM
        addOptionalSensorField(
            this,
            config,
            T.FAN_RPM,
            'fanrpm',
            'Fan RPM',
            'mdi:fan',
            {
                state_class: 'measurement',
                unit_of_measurement: 'rpm',
                suggested_display_precision: 0,
            },
            (raw) => raw * 10,
        )

        const racMode = this.raw_clip_state[T.CAPS_RAC_MODE]
        if (racMode & T.RAC_MODE_AIRCLEAN) {
            this.addModeDependentConfigSwitchField(
                config,
                T.AIRCLEAN,
                'airclean',
                /* Same desc as in lg_thinq */
                'Air purify',
                'mdi:air-purifier',
                'airClean',
            )
        }

        const jetCool: boolean = !!(subMode & T.RAC_SUBMODE_JET_COOL)
        const jetHeat: boolean = !!(subMode & T.RAC_SUBMODE_JET_HEAT)
        if (jetCool || jetHeat) {
            this.addJetField(config, T.JET, 'jet', 'Jet', 'mdi:wind-power', jetCool, jetHeat)
        }

        const reserve = this.raw_clip_state[T.CAPS_RESERVE]
        if (reserve & T.RESERVE_SLEEP_TIMER) {
            // 15h - displayed in hex as "FH"
            addTimerField(this, config, T.SLEEP_TIMER, 'sleeptimer', 'Sleep timer', 'mdi:bed-clock', 15)
        }

        // ONOFF_TIMER, or TIMEBS_ONOFF: units advertising the latter (H09S1D) accept the same relative timers
        if (reserve & (T.RESERVE_ONOFF_TIMER | T.RESERVE_TIMEBS_ONOFF)) {
            addTimerField(this, config, T.START_TIMER, 'starttimer', 'Turn-on timer', 'mdi:timer-play', 24)
            addTimerField(this, config, T.STOP_TIMER, 'stoptimer', 'Turn-off timer', 'mdi:timer-stop', 24)
        }

        if (racMode & T.RAC_MODE_ENERGY_SAVE) {
            // Can be enabled only when running in the cooling mode
            this.addModeDependentConfigSwitchField(
                config,
                T.ENERGY_SAVE,
                'energysave',
                'Energy saving',
                'mdi:flower',
                'energySave',
                (mode) => mode === COOL,
            )
        }

        // AIAUTODRY: AUTODRY is the user setting (0=off, 255=on), not a status
        const autoDrySetting = !!(this.raw_clip_state[T.CAPS_RAC_MODE_EXT2] & T.RAC_MODE_EXT2_AIAUTODRY)

        if (racMode & T.RAC_MODE_AUTODRY && autoDrySetting) {
            config['components']['autodry'] = tombstone('binary_sensor')
            addConfigSwitchField(this, config, T.AUTODRY, 'autodrysetting', 'Auto dry', 'mdi:hair-dryer', 255)

            addOptionalSensorField(
                this,
                config,
                T.AUTODRY_REMAIN,
                'autodryremain',
                'Auto dry remaining',
                'mdi:hair-dryer-outline',
                { unit_of_measurement: '%', suggested_display_precision: 0 },
            )

            const fans = this.raw_clip_state[T.CAPS_AUTODRY_FAN_MODES]
            if (fans) {
                const supported = AUTODRY_FAN_MODES.options.filter((opt) => fans & (1 << AUTODRY_FAN_MODES.unmap(opt)!))
                addSelectField(
                    this,
                    config,
                    T.AUTODRY_FAN,
                    'autodryfan',
                    'Auto dry fan',
                    'mdi:fan',
                    supported,
                    AUTODRY_FAN_MODES,
                )
            }
        } else if (racMode & T.RAC_MODE_AUTODRY) {
            const compADry = {
                platform: 'binary_sensor',
                unique_id: '$deviceid-autodry',
                name: 'Auto dry',
                icon: 'mdi:hair-dryer',
                entity_category: 'diagnostic',
            }
            const compADryRem = {
                platform: 'sensor',
                unique_id: '$deviceid-autodryremain',
                name: 'Auto dry remaining',
                icon: 'mdi:hair-dryer-outline',
                unit_of_measurement: '%',
                suggested_display_precision: 0,
                entity_category: 'diagnostic',
            }
            config['components']['autodry'] = compADry
            config['components']['autodryremain'] = compADryRem

            this.addField(config, {
                id: T.AUTODRY,
                name: '',
                comp: 'autodry',
                writable: false,
                read_xform: (raw) => (raw ? 'ON' : 'OFF'),
            })

            this.addField(config, {
                id: T.AUTODRY_REMAIN,
                name: '',
                comp: 'autodryremain',
                writable: false,
            })
        }

        if (this.getIDUActionRunningTLVNum() != null) {
            this.addField(
                config,
                {
                    id: this.getIDUActionRunningTLVNum(),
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

        this.modeChangeHooks.push(() => {
            this.updateClimateAction()
        })

        // RAC_88_DISPLAY_CONTROL is the only display bit of the H09S1DA, which also uses the inverted
        // polarity (0 = on). If other units with it turn out to behave the same, they may not need the allowlist.
        const checksum = this.raw_clip_state[T.CAPS_EEPROM_CHECKSUM]
        const displayLightSupported =
            !!(this.raw_clip_state[T.CAPS_DISPLAY] & (T.DISPLAY_BRIGHTNESS_CONTROL | T.DISPLAY_RAC_88_CONTROL)) &&
            DISPLAY_LIGHT_EEPROM_CHECKSUMS.has(checksum)
        if (displayLightSupported) {
            const on = DISPLAY_LIGHT_EEPROM_CHECKSUMS.get(checksum)!
            addConfigSwitchField(
                this,
                config,
                T.DISPLAY_LIGHT,
                'displaylight',
                'Display light',
                'mdi:lightbulb-outline',
                on,
                1 - on,
            )
        }

        this.addExtendedFeatures(config)

        if (this.filterLifeTime) {
            const filterUsed = {
                platform: 'sensor',
                unique_id: '$deviceid-filterused',
                state_topic: '$this/filterused',
                name: 'Filter used time',
                icon: 'mdi:air-filter',
                device_class: 'duration',
                unit_of_measurement: 'h',
                state_class: 'total_increasing',
                entity_category: 'diagnostic',
            }
            config['components']['filterused'] = filterUsed
            const filterLife = {
                platform: 'sensor',
                unique_id: '$deviceid-filterlife',
                state_topic: '$this/filterlife',
                name: 'Filter life time',
                icon: 'mdi:air-filter',
                device_class: 'duration',
                unit_of_measurement: 'h',
                entity_category: 'diagnostic',
            }
            config['components']['filterlife'] = filterLife
            const filterChanged = {
                platform: 'sensor',
                unique_id: '$deviceid-filterchangeddate',
                state_topic: '$this/filterchangeddate',
                name: 'Filter usage last reset',
                icon: 'mdi:calendar-refresh-outline',
                device_class: 'date',
                entity_category: 'diagnostic',
            }
            config['components']['changeddate'] = filterChanged

            const filterReset = {
                platform: 'button',
                unique_id: '$deviceid-filterreset',
                command_topic: '$this/filterreset/set',
                name: 'Reset filter usage',
                icon: 'mdi:calendar-refresh-outline',
                entity_category: 'diagnostic',
            }
            config['components']['filterreset'] = filterReset
            this.fields_by_ha['filterreset'] = {
                name: '',
                comp: '',
                write_xform: (val) => (val === 'PRESS' ? 1 : 0),
                write_callback: (val) => {
                    if (val === 1) {
                        this.filterDoReset = true
                        // do a query first to get the most recent pre-reset values
                        this.sendFilterQuery()
                    }
                    return false
                },
            }
        }

        // accumMode is what makes the ThinQ app show its energy widgets; units with a MOMENTARY mode
        // report their power in POWER_METER (others, e.g. most multi-split IDUs, report 0)
        const accumMode = this.raw_clip_state[T.CAPS_ACCUM_MODE]
        if (accumMode & (T.ACCUM_MOMENTARY_INOUTDOOR | T.ACCUM_MOMENTARY_OUTDOOR)) {
            const energyCurrent = {
                platform: 'sensor',
                unique_id: '$deviceid-energy_current',
                state_topic: '$this/energy_current',
                name: 'Power',
                device_class: 'power',
                unit_of_measurement: 'W',
                state_class: 'measurement',
                suggested_display_precision: 0,
            }

            config['components']['energy_current'] = energyCurrent

            // With MOMENTARY_OUTDOOR (e.g. H09S1DA on a multi-split system) the raw value matched a power meter on
            // the outdoor unit. Without it (single-split units, see #62), the measurements reported by AC appear to
            // be Watts, but they are not accurate in several aspects:
            // - the value is biased by +50
            // - idle consumption (around 4W) and the 4-way valve is not included
            // - fan modes' consumption appears to be approximated
            //
            // The formula below is expected to be within +/-10% of the actual power consumption. The discrepancy may
            // be highest in fan-only modes.
            this.addField(config, {
                id: T.POWER_METER,
                name: '',
                comp: 'energy_current',
                writable: false,
                read_xform: accumMode & T.ACCUM_MOMENTARY_OUTDOOR ? undefined : (raw) => Math.max(5, raw - 60),
            })
        }

        this.setConfig(config)
        this.descriptions.publish(this)
        this.modeGate.publishAvailability()

        if (this.filterLifeTime) {
            this.publishFilterData()

            /*
             * Refresh only once a day since a query might do an EEPROM
             * write.
             */
            this.filterQueryTimer = setInterval(
                () => {
                    this.log('sending periodic filter data refresh query')
                    this.sendFilterQuery()
                },
                24 * 60 * 60 * 1000,
            )
        }

        this.query()
    }

    addJetField(
        config: DeviceDiscovery,
        id: number,
        name: string,
        desc: string,
        icon: string,
        jetCool: boolean,
        jetHeat: boolean,
    ) {
        const descFull =
            desc + ' ' + (jetCool ? 'cool' : '') + (jetCool && jetHeat ? '/' : '') + (jetHeat ? 'heat' : '')

        const comp = {
            platform: 'switch',
            unique_id: '$deviceid-' + name,
            name: descFull,
            icon: icon,
            entity_category: 'config',
            optimistic: true,
        }
        config['components'][name] = comp

        this.addField(config, {
            id: id,
            name: '',
            comp: name,
            write_xform: (val) => {
                this.jetMode = val === 'ON'
                if (!this.jetMode) return 0

                /* ON */
                if (jetCool && this.getModeTLV() === COOL) return 1
                if (jetHeat && this.getModeTLV() === HEAT) return 2
                return 0
            },
            read_xform: (raw) => {
                if (jetCool && this.getModeTLV() === COOL && raw == 1) return 'ON'
                if (jetHeat && this.getModeTLV() === HEAT && raw == 2) return 'ON'
                return 'OFF'
            },
            read_callback: (val) => {
                // Ignore read value if not running
                const powerTLV = this.getPowerTLV()
                if (powerTLV === 0 || powerTLV == null) return false

                // Ignore read value if not in the right mode
                if (!((jetCool && this.getModeTLV() === COOL) || (jetHeat && this.getModeTLV() === HEAT))) return false

                this.jetMode = val === 'ON'
                return true
            },
            write_callback: (val) => {
                /*
                 * Writing '1' in OFF state seem to immediately
                 * power on into the cooling mode, while writing
                 * '2' in the OFF state is ignored.
                 * Be consistent and only allow enabling Jet mode
                 * when running in the right mode.
                 */
                return (
                    this.getPowerTLV() !== 0 &&
                    ((jetCool && this.getModeTLV() === COOL) || (jetHeat && this.getModeTLV() === HEAT))
                )
            },
        })

        /*
         * This value needs to be written at each power up in heat/cool mode,
         * but in a separate message.
         */
        this.modeChangeHooks.push(() => {
            if (this.jetMode === undefined) return
            this.setProperty(name + '-', this.jetMode ? 'ON' : 'OFF')
        })
    }

    /*
     * Features of newer indoor units (verified on H09S1D, firmware 0x55703). Each one is gated on
     * the capability bit LG's modelJSON names for it; the requirements and descriptions follow the
     * owner's manual (MFL72096416, wall mounted, 2024).
     */
    addExtendedFeatures(config: DeviceDiscovery) {
        const caps = (tag: number, mask: number) => !!(this.raw_clip_state[tag] & mask)
        const has = (tag: number) => this.raw_clip_state[tag] != null
        const onOff = {
            write_xform: (val: string) => (val === 'ON' ? 1 : 0),
            read_xform: (raw: number) => (raw ? 'ON' : 'OFF'),
        }

        // airPolution SENSOR_HUMID_SUPPORT
        if (caps(T.CAPS_AIR_POLUTION, T.AIR_POLUTION_SENSOR_HUMID) && has(T.HUMIDITY)) {
            config['components']['humidity'] = allowExtendedType<
                ComponentInfo,
                ComponentInfo & Record<string, unknown>
            >({
                platform: 'sensor',
                unique_id: '$deviceid-humidity',
                state_topic: '$this/humidity',
                name: 'Humidity',
                device_class: 'humidity',
                unit_of_measurement: '%',
                state_class: 'measurement',
            })
            this.addField(config, {
                id: T.HUMIDITY,
                name: 'current_humidity',
                comp: 'climate',
                state_topic: 'topic',
                writable: false,
                read_callback: (val) => {
                    this.publishProperty('humidity', val)
                    return true
                },
            })
        }

        // wMode AI_AIR cool/heat. 1 = on in either mode.
        if (caps(T.CAPS_WMODE, T.WMODE_AI_AIR)) {
            const req = this.runningIn('AC on, in Cooling or Heating', [COOL, HEAT])
            this.modeGate.addField(
                config,
                T.AI_AIR,
                'aiair',
                { name: 'AI Air', icon: 'mdi:robot-outline' },
                onOff,
                false,
                req,
            )
            this.descriptions.add(
                config,
                'aiair',
                'AI Air: fan speed and airflow direction adjust automatically to reach the set temperature quickly. ' +
                    'Changing the mode or starting Jet ends it.',
                req.text,
            )
        }

        // racModeExt ACTIVE_ENERGY_CONTROL
        if (caps(T.CAPS_RAC_MODE_EXT, T.RAC_MODE_EXT_ACTIVE_ENERGY_CONTROL)) {
            const coolOnly = this.runningIn('AC on, in Cooling', [COOL])
            this.modeGate.addField(
                config,
                T.ENERGY_SAVE,
                'energylimit',
                {
                    platform: 'select',
                    name: 'Active energy control',
                    icon: 'mdi:flash',
                    options: ENERGY_LIMITS.options,
                },
                { write_xform: (val) => ENERGY_LIMITS.unmap(val), read_xform: (raw) => ENERGY_LIMITS.map(raw) },
                true,
                coolOnly,
            )
            this.descriptions.add(
                config,
                'energylimit',
                'Energy Control: limits the power input to 80, 60 or 40 % of the rated input, which also reduces ' +
                    'cooling capacity. The choice is re-applied whenever the AC is back in Cooling.',
                coolOnly.text,
            )
        }

        // Soft Air: the other bits are kept. The unit drops the fan to low while it is on and restores
        // it afterwards.
        if (has(T.SOFT_AIR)) {
            const req = this.runningIn('AC on, in Cooling or Fan', [COOL, FAN])
            this.modeGate.addField(
                config,
                T.SOFT_AIR,
                'softair',
                { name: 'Soft Air', icon: 'mdi:weather-windy' },
                {
                    write_xform: (val) =>
                        (this.raw_clip_state[T.SOFT_AIR] & ~T.SOFT_AIR_BIT) | (val === 'ON' ? T.SOFT_AIR_BIT : 0),
                    read_xform: (raw) => (raw & T.SOFT_AIR_BIT ? 'ON' : 'OFF'),
                },
                false,
                req,
            )
            this.descriptions.add(
                config,
                'softair',
                'Soft Air: directs the airflow upwards so you stay cool without feeling a draft. The fan runs low ' +
                    'while it is on. Changing the mode ends it.',
                req.text,
            )
        }

        // racModeExt WINDOW_DETECTION: bit 0 of WINDOW_DETECTION, the other bits must be kept
        if (caps(T.CAPS_RAC_MODE_EXT, T.RAC_MODE_EXT_WINDOW_DETECTION) && has(T.WINDOW_DETECTION)) {
            addConfigSwitchField(
                this,
                config,
                T.WINDOW_DETECTION,
                'windowdetection',
                'Window detection',
                'mdi:window-open-variant',
            )
            const def = this.fields_by_id[T.WINDOW_DETECTION]
            def.write_xform = (val) => (this.raw_clip_state[T.WINDOW_DETECTION] & ~1) | (val === 'ON' ? 1 : 0)
            def.read_xform = (raw) => (raw & 1 ? 'ON' : 'OFF')
            this.describeFeature(
                config,
                'windowdetection',
                'Window Open Detection: in Cooling or Heating, a sudden temperature change (an open window) switches ' +
                    'the AC to Energy Control (8O/6O/4O on the display) until the window is closed or the mode changes.',
            )
        }

        // racMode AC_MAIN_LH_TITLE_W: wMode.lowHeating
        if (caps(T.CAPS_RAC_MODE, T.RAC_MODE_LOW_HEATING)) {
            const heatOnly = this.runningIn('AC on, in Heating', [HEAT])
            this.modeGate.addField(
                config,
                T.LOW_HEATING,
                'lowheating',
                { name: 'Low heating', icon: 'mdi:snowflake-thermometer' },
                onOff,
                false,
                heatOnly,
            )
            this.descriptions.add(
                config,
                'lowheating',
                'Low Heating (LH): keeps the room at about 10 °C so nothing freezes while you are away. ' +
                    'Changing the temperature, fan speed or mode cancels it.',
                heatOnly.text,
            )
        }

        // sacSubMode SUPPORT_SOUND_ON_OFF. bellSound.control: 0 = beep on, 1 = muted (as the ThinQ app shows it)
        if (caps(T.CAPS_SAC_SUBMODE, T.SAC_SUBMODE_SOUND_ON_OFF) && has(T.BEEP)) {
            addConfigSwitchField(this, config, T.BEEP, 'beep', 'Beep', 'mdi:volume-high', 0, 1)
            this.describeFeature(config, 'beep', 'The beep when a setting changes. Off is the "Mute" function.')
        }

        // commonFunc GOODSLEEP (the manual's "Sleep+"). These are stored preferences the unit keeps while
        // switched off; they only act while the Sleep timer runs in Cooling. Greyed out while the AC is off,
        // but the stored value is always reported.
        if (caps(T.CAPS_COMMON_FUNC, T.COMMON_FUNC_GOODSLEEP) && has(T.GOODSLEEP)) {
            const whileOn = this.runningIn('AC on')
            const options: [number, string, string, string][] = [
                [
                    T.GOODSLEEP,
                    'goodsleep',
                    'GoodSleep',
                    'Sleep+: while the Sleep timer runs in Cooling, the AC learns and adjusts the temperature and ' +
                        'fan speed for sleeping. Nothing changes until a Sleep timer is set.',
                ],
                [
                    T.GOODSLEEP_OP,
                    'goodsleepop',
                    'GoodSleep adjusts operation',
                    'Lets Sleep+ adjust the fan and operation.',
                ],
                [
                    T.GOODSLEEP_TEMP,
                    'goodsleeptemp',
                    'GoodSleep adjusts temperature',
                    'Lets Sleep+ adjust the set temperature.',
                ],
            ]
            for (const [id, name, desc, description] of options) {
                if (!has(id)) continue
                addConfigSwitchField(this, config, id, name, desc, 'mdi:sleep')
                this.describeFeature(config, name, description, whileOn)
            }
        }

        // Absence detection (miscFuncState.absencePowerSaving / absenceDetectionTime, 0x1f0 / 0x1ef) is not
        // exposed: it needs the human detecting (radar) sensor, which units like the H09S1DA (modelJSON
        // support.vision = NON) lack, although they accept and report the values.

        // Auto Clean+ (auto dry) and its fan, see the RAC_MODE_AUTODRY block
        this.describeFeature(
            config,
            'autodrysetting',
            'Auto Clean+: after Cooling or Dry, dries the inside of the indoor unit for up to 20 minutes to ' +
                'prevent moisture and odours. Can be set with the AC off.',
        )
        this.describeFeature(config, 'autodryfan', 'Fan speed used while Auto Clean+ dries the indoor unit.')

        if (!this.descriptions.has('displaylight') && config['components']['displaylight'])
            this.describeFeature(
                config,
                'displaylight',
                'The indoor unit display. Off is the "Light Off" function; a remote button press lights it briefly.',
            )

        // Requirements of the long-standing features, per the owner's manuals (DC12RT and H09S1D)

        // the sleep timer can only be set while the AC is on
        if (this.fields_by_id[T.SLEEP_TIMER]) {
            const whileOn = this.runningIn('AC on')
            const hours = this.raw_clip_state[T.CAPS_RESERVE] & T.RESERVE_SLEEP_TIMER_12H ? 12 : 7
            this.fields_by_id[T.SLEEP_TIMER].write_callback = () => this.modeGate.met(whileOn)
            this.describeFeature(
                config,
                'sleeptimer',
                `Turns the AC off after the set time (the remote allows up to ${hours} h). In Cooling it raises the ` +
                    'temperature by up to 2 °C for a more comfortable sleep.',
                whileOn,
            )
        }
        for (const name of ['starttimer', 'stoptimer'])
            this.describeFeature(config, name, 'Turns the AC on or off after the set time (up to 24 h).')

        // Jet: only in the modes the unit advertises it for (see addJetField)
        const subMode = this.raw_clip_state[T.CAPS_RAC_SUBMODE]
        const jetModes = [
            subMode & T.RAC_SUBMODE_JET_COOL ? COOL : -1,
            subMode & T.RAC_SUBMODE_JET_HEAT ? HEAT : -1,
        ].filter((m) => m >= 0)
        if (jetModes.length)
            this.describeFeature(
                config,
                'jet',
                'Jet: strong airflow for 30 minutes to cool or heat the room quickly, then back to the previous setting.',
                this.runningIn(
                    jetModes.length === 2
                        ? 'AC on, in Cooling or Heating'
                        : jetModes[0] === COOL
                          ? 'AC on, in Cooling'
                          : 'AC on, in Heating',
                    jetModes,
                ),
            )

        // Energy saving (DC12RT and similar, RAC_MODE_ENERGY_SAVE): Cooling only
        this.describeFeature(
            config,
            'energysave',
            'Energy saving: reduces the power input, which also reduces cooling capacity. The choice is re-applied ' +
                'whenever the AC is back in Cooling.',
            this.runningIn('AC on, in Cooling', [COOL]),
        )

        // Air purify (ionizer): can be set any time, applied once the AC runs
        this.describeFeature(
            config,
            'airclean',
            'Air purify: the ionizer reduces bacteria and other substances in the air. Set it any time; it is ' +
                'applied while the AC runs.',
        )
    }

    addModeDependentConfigSwitchField(
        config: DeviceDiscovery,
        id: number,
        name: string,
        desc: string,
        icon: string,
        field_name: 'airClean' | 'energySave',
        check_mode?: CheckMode,
    ) {
        const comp = {
            platform: 'switch',
            unique_id: '$deviceid-' + name,
            name: desc,
            icon: icon,
            entity_category: 'config',
            optimistic: true,
        }
        config['components'][name] = comp

        this.addField(config, {
            id: id,
            name: '',
            comp: name,
            write_xform: (val) => (val === 'ON' ? 1 : 0),
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
            read_callback: (val) => {
                // Ignore read value if not running
                const powerTLV = this.getPowerTLV()
                if (powerTLV === 0 || powerTLV == null) return false

                // Ignore read value if not in the right mode
                if (!!check_mode && !check_mode(this.getModeTLV())) return false

                this[field_name] = val === 'ON'
                return true
            },
            write_callback: (val) => {
                this[field_name] = val === 1

                // No need to write the value if not running in the right mode
                return this.getPowerTLV() !== 0 && (!check_mode || check_mode(this.getModeTLV()))
            },
        })

        if (!!check_mode) {
            this.modeChangeHooks.push(() => {
                if (this[field_name] === undefined) return
                this.setProperty(name + '-', this[field_name] ? 'ON' : 'OFF')
            })
        } else {
            this.powerChangeHooks.push(() => {
                if (this[field_name] === undefined) return
                if (this.getPowerTLV() === 0) return
                /*
                 * This value needs to be written at each power up,
                 * but in a separate message.
                 */
                this.setProperty(name + '-', this[field_name] ? 'ON' : 'OFF')
            })
        }
    }
}
