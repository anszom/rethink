// Base for the LG dehumidifiers: the humidifier entity, the fields they share and the init sequence.
// Models differ by their DhumProfile, and by overriding addFeatures() and sendFanSpeedTlvs().
import TLVDevice from './tlv_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection, type HumidifierComponent } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import * as TLV from '@/util/tlv'
import HADevice from './base'
import type { Enum } from '@/util/enum'

/**
 * TLV tags present in capability (0xA7/0x01) packets — store during the caps query phase
 * but do not publish as entity values. After caps are received, 0x336 is handled as
 * current humidity via its field definition.
 */
const CAPS_ONLY_TAGS = new Set([0x2d5, 0x2d6, 0x336, 0x2e5, 0x2e6, 0x2da])

/** Power, mode, fan speed and target humidity: the reply to the values query carries all four. */
const CORE_STATE_TAGS = [0x1f7, 0x1f9, 0x1fa, 0x253]

/** Observed on bucket-empty notify when the tank is reinstalled (0x2b1=256, 0x2b2=0). */
const BUCKET_EMPTIED_EVENT = 256

export type DhumProfile = {
    modes: Enum<string>
    fanSpeeds: Enum<string>
    /** Entering these modes resets fan speed to low (high remains user-selectable). */
    silentModes: ReadonlySet<number>
    /** the sleep timer's maximum, h */
    sleepTimerHours: number
}

export default class DhumDevice extends TLVDevice {
    powerStatePrev?: boolean
    modePrev?: string
    modeClipPrev?: number
    initialValuesReceived = false
    private valuesQueries = 0

    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        meta: Metadata,
        readonly profile: DhumProfile,
    ) {
        super(HA, thinq)
        const { modes, fanSpeeds, silentModes } = profile
        const config: DeviceDiscovery & { components: { humidifier: HumidifierComponent } } = allowExtendedType({
            ...HADevice.config(meta, { name: 'LG Dehumidifier' }),
            components: {
                humidifier: {
                    platform: 'humidifier',
                    unique_id: '$deviceid-humidifier',
                    name: null,
                    device_class: 'dehumidifier',
                    modes: modes.options,
                    min_humidity: 30,
                    max_humidity: 70,
                } satisfies HumidifierComponent,
                ionizer: {
                    platform: 'switch',
                    unique_id: '$deviceid-ionizer',
                    name: 'Ionizer',
                    icon: 'mdi:air-filter',
                },
                uv_nano: {
                    platform: 'switch',
                    unique_id: '$deviceid-uv_nano',
                    name: 'UVnano',
                    icon: 'mdi:lightbulb',
                },
                bucket_light: {
                    platform: 'switch',
                    unique_id: '$deviceid-bucket_light',
                    name: 'Bucket Light',
                    icon: 'mdi:lightbulb-on',
                },
                // MQTT humidifier platform has no fan_mode support; use a select entity instead.
                fan_speed: {
                    platform: 'select',
                    unique_id: '$deviceid-fan_speed',
                    name: 'Fan speed',
                    icon: 'mdi:fan',
                    options: fanSpeeds.options,
                },
                current_humidity: {
                    platform: 'sensor',
                    unique_id: '$deviceid-current_humidity',
                    name: 'Current humidity',
                    device_class: 'humidity',
                    unit_of_measurement: '%',
                    state_class: 'measurement',
                    state_topic: '$this/humidifier-current_humidity',
                },
                bucket_full: {
                    platform: 'binary_sensor',
                    unique_id: '$deviceid-bucket_full',
                    name: 'Bucket full',
                    icon: 'mdi:water-alert',
                    device_class: 'problem',
                    payload_on: 'ON',
                    payload_off: 'OFF',
                    state_topic: '$this/bucket_full-',
                },
            },
        })

        // power (0x1f7) - registered as humidifier-power; we wire bare state/command below
        this.addField(
            config,
            {
                id: 0x1f7,
                name: 'power',
                comp: 'humidifier',
                write_xform: (val) => (val === 'ON' ? 1 : 0),
                write_attach: (raw) => (raw ? [0x1f9] : []),
                read_xform: (raw) => (raw ? 'ON' : 'OFF'),
                read_callback: (val) => {
                    const powerState = val === 'ON'
                    if (this.powerStatePrev !== powerState) {
                        // future hooks
                    }
                    this.powerStatePrev = powerState
                    return true // allow the power state publish
                },
            },
            false,
        )

        // mode / op mode
        this.addField(config, {
            id: 0x1f9,
            name: 'mode',
            comp: 'humidifier',
            read_xform: (raw) => modes.map(raw),
            read_callback: () => {
                const mode = this.raw_clip_state[0x1f9]
                if (
                    mode != null &&
                    silentModes.has(mode) &&
                    (this.modeClipPrev == null || !silentModes.has(this.modeClipPrev))
                ) {
                    this.publishFanSpeedState('low')
                }
                if (mode != null) this.modeClipPrev = mode
                return true
            },
            write_xform: (val) => {
                if (val === 'off' || val === undefined) {
                    this.setProperty('humidifier-power', 'OFF')
                    return undefined
                }

                const mode = modes.options.find((label) => label.toLowerCase() === val.toLowerCase())
                const clip = modes.unmap(mode ?? '')
                if (clip === undefined) return undefined

                // Power on via attached 0x1f7
                this.raw_clip_state[0x1f7] = 1

                if (silentModes.has(clip) && (this.modeClipPrev == null || !silentModes.has(this.modeClipPrev))) {
                    this.raw_clip_state[0x1fa] = 2
                    this.publishFanSpeedState('low')
                }
                this.modeClipPrev = clip
                return clip
            },
            write_attach: [0x1f7],
        })

        this.addField(config, {
            id: 0x1fa,
            name: '',
            comp: 'fan_speed',
            read_xform: (raw) => fanSpeeds.map(raw),
            read_callback: (val) => {
                this.publishFanSpeedState(typeof val === 'string' ? val : String(val))
                return false
            },
            write_xform: (val) => fanSpeeds.unmap(val),
            write_callback: (val) => this.sendFanSpeedTlvs(val),
        })

        // current humidity: ThinQ maps 0x336 → airState.humidity.current (live packets).
        // 0x1fd is a different property on this platform family (temperature on RAC/WIN).
        this.addField(config, {
            id: 0x336,
            name: 'current_humidity',
            comp: 'humidifier',
            state_topic: 'topic',
            writable: false,
        })

        // target humidity setpoint (0x253 on live A7/0x04 notify packets, e.g. v=35)
        this.addField(config, {
            id: 0x253,
            name: 'target_humidity',
            comp: 'humidifier',
            read_xform: (raw) => raw,
            read_callback: (val) => {
                const n = typeof val === 'number' ? val : Number(val)
                return n >= 30 && n <= 70
            },
            write_xform: (valStr) => {
                let val = Number(valStr)
                if (val < 30) val = 30
                if (val > 70) val = 70
                val = Math.round(val)
                this.raw_clip_state[0x1f7] = 1
                return val
            },
            write_attach: [0x1f7, 0x1f9],
        })

        // ionizer on/off (0x360 on live notify packets: 0=OFF, 1=ON)
        this.addField(config, {
            id: 0x360,
            name: '',
            comp: 'ionizer',
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
            write_xform: (val) => (val === 'ON' ? 1 : 0),
            write_attach: [0x1f7, 0x1f9],
        })

        // UVnano (0x2a2 on live notify packets: 0=OFF, 1=ON)
        this.addField(config, {
            id: 0x2a2,
            name: '',
            comp: 'uv_nano',
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
            write_xform: (val) => (val === 'ON' ? 1 : 0),
            write_attach: [0x1f7, 0x1f9],
        })

        // bucket light (0x21e on live notify packets: 0=OFF, 1=ON)
        this.addField(config, {
            id: 0x21e,
            name: '',
            comp: 'bucket_light',
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
            write_xform: (val) => (val === 'ON' ? 1 : 0),
        })

        this.addTimerField(config, 0x21b, 'off_timer', 'Sleep timer', 'mdi:bed-clock', profile.sleepTimerHours)

        this.addFeatures(config)

        // Wire bare state_topic/command_topic (expected by humidifier platform) to our 'power' property
        const hum = (config.components as any).humidifier
        hum.state_topic = '$this/humidifier-power'
        hum.command_topic = '$this/humidifier-power/set'

        this.setConfig(config)
    }

    /** Adds what only this model has. To be overridden. */
    addFeatures(config: DeviceDiscovery) {}

    addTimerField(config: DeviceDiscovery, id: number, name: string, desc: string, icon: string, max: number) {
        const step = 1
        const comp = {
            platform: 'number',
            unique_id: '$deviceid-' + name,
            name: desc,
            icon: icon,
            device_class: 'duration',
            unit_of_measurement: 'h',
            min: 0,
            max: max,
            step: step,
            mode: 'slider',
        } as const
        config['components'][name] = comp

        /*
         * HA unit is hours; TLV is minutes (hours×60), same as RAC timers on 0x21b.
         * Countdown notifies also report remaining time in minutes.
         */
        this.addField(config, {
            id: id,
            name: '',
            comp: name,
            read_xform: (raw) => Math.ceil(raw / 60 / step) * step,
            write_xform: (val) => Math.round(Number(val) * 60),
        })
    }

    private fanSpeedFromClip(raw?: number): string {
        const v = raw ?? this.raw_clip_state[0x1fa]
        if (v == null) return 'low'
        return this.profile.fanSpeeds.map(v) ?? String(v)
    }

    private publishFanSpeedState(override?: string) {
        const state = override ?? this.fanSpeedFromClip()
        this.publishProperty('fan_speed-', state)
    }

    /** To be overridden by a model that needs more than a plain 0x1fa write: send it here and return false. */
    sendFanSpeedTlvs(fan: number) {
        return true
    }

    processKeyValue(k: number, v: number) {
        if (this.query_caps_timeout !== undefined && CAPS_ONLY_TAGS.has(k)) {
            this.raw_clip_state[k] = v
            return
        }
        // Mode-fan capability rows (0x2d7/0x2d8/0x2d9) repeat once per mode — not global state.
        if (k === 0x2d7 || k === 0x2d8 || k === 0x2d9) return
        if (k === 0x2b1) {
            this.raw_clip_state[k] = v
            if (v === BUCKET_EMPTIED_EVENT) this.publishProperty('bucket_full-', 'OFF')
            return
        }
        if (k === 0x2b2) {
            this.raw_clip_state[k] = v
            this.publishProperty('bucket_full-', v !== 0 ? 'ON' : 'OFF')
            return
        }
        super.processKeyValue(k, v)
    }

    isCapsResponse(tlvArray: TLV.TLV[]) {
        return tlvArray.some(({ t }) => t === 0x2da)
    }

    query() {
        this.valuesQueries++
        super.query()
    }

    isValuesResponse(tlvArray: TLV.TLV[]) {
        // A change notification carries only the tags that changed. In case a unit never replies
        // with all four, the next packet counts after four queries.
        return this.valuesQueries > 4 || CORE_STATE_TAGS.every((tag) => tlvArray.some(({ t }) => t === tag))
    }

    valuesReceived() {
        if (this.initialValuesReceived) return
        this.initialValuesReceived = true

        this.send_custom('setMaskingInfo', 0, { blacklist_tlv: '1200' })
    }
}
