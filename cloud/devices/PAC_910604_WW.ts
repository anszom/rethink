import ACDevice, { DEFAULT_FEATURES } from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { ClimateComponent, DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { Enum } from '@/util/enum'
import { codeBits } from './ac/caps'
import { climateSwing } from './ac/climate'
import { FAN_MODES, OP_MODES } from './ac/enums'
import { addExperimentalPACControls } from './ac/pac_experimental'
import crc16 from '@/util/crc16'
import type { TLV } from '@/util/tlv'
import { swing } from './ac/features/swing'
import { mFilter } from './ac/features/filter_mfilter'
import { comfort } from './ac/features/comfort'
import { addConfigSwitchField, addOptionalSensorField, addSelectField } from './ac/tlv_entities'
import * as T from './ac/tags'

// Tags of this model that the wall units lack, or use differently. Each was verified by toggling it on
// the unit or in the app (on -> off round trips); PM and humidity were cross-checked with the app.
const HUMAN_SENSE = 0x208
const LONG_POWER = 0x209
const COOL_POWER = 0x236
const SMART_CARE = 0x23e
const SMART_GUIDE = 0x23f
const AIR_QUALITY = 0x240
const PM1 = 0x333
const PM25 = 0x334
const PM10 = 0x335
// hours in service, counting up (T.FILTER_REMAINING on the units that count down): the app shows 10 of
// 720 h as "10 h used, 710 h remaining"
const FILTER_USED = 0x355

// This unit has been seen answering LG's caps and values queries, which start 00 01 and carry sequence
// number 0, but not the header TLVDevice uses (01 01, sequence 1). Both queries copy LG's.
const LG_QUERY_HEADER = [0, 1, 2, 2, 0]

// The FAN_MODES labels, and 9, LG's LONGPOWER (set by Long power)
const FAN_SPEEDS = Enum.of({ ...FAN_MODES.toCodes(), 'long power': 9 })

/**
 * Fan values arrive as level x 0x0101 (both bytes equal: 0x0202, 0x0404 ...).
 * While energy saving engages the device emits one frame with 0xFF in one of the
 * bytes (0xFF04 or 0x04FF observed); the other byte still carries the level.
 */
function fanLevel(raw: number): number {
    const lo = raw & 0xff
    return lo === 0xff ? (raw >> 8) & 0xff : lo
}

// Vertical swing is a plain on/off on this unit; it has no vane positions.
const SWING_V = Enum.of({ on: 1, off: 0 })

// Bit-split field: low byte = right vane, high byte = left vane. Each vane was driven separately on the
// unit to confirm the encoding; 'both' was never captured as a command, only as the resulting state.
const SWING_H = Enum.of({
    off: 0,
    right: 1,
    left: 256,
    both: 257,
})

const HUMAN_SENSE_MODES = Enum.of({
    off: 0,
    direct: 1,
    indirect: 2,
})

// The panel showed "Good" at capture start (wire value 1) and switched to "Very bad" (wire value 4)
// immediately after an aerosol spray. The middle two grades of the panel's four-grade scale were not
// captured; 2 and 3 are inferred from the order of the observed ends.
const AIR_QUALITY_GRADES = Enum.of({
    good: 1,
    moderate: 2,
    bad: 3,
    'very bad': 4,
})

const WIND_MODES = ['off', 'cool power', 'long power']

/**
 * LG floor-standing air conditioner FQ18PADNQN
 */
export default class Device extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(
            HA,
            thinq,
            meta,
            {
                tempStep: 1,
                overrideCaps: {
                    // reported as 2 4 6 (and 12 14 16, unknown); the unit also reports auto (8), and the
                    // speeds of Cool power (7) and Long power (9)
                    [T.CAPS_FAN_MODES]: codeBits(2, 4, 6, 7, 8, 9),
                    // reported as 16-30 °C, but the unit has no heating; the cool limits are 18-30 °C as in
                    // the modelJSON
                    [T.CAPS_TEMP_MIN_HEAT]: 0,
                    [T.CAPS_TEMP_MAX_HEAT]: 0,
                },
            },
            'LG Stand Air Conditioner',
        )
    }

    queryCaps() {
        this.send(LG_QUERY_HEADER, [{ t: T.QUERY, v: 1 }])
    }

    query() {
        this.send(LG_QUERY_HEADER, [{ t: T.QUERY, v: 2 }])
        this.query_last_timestamp = performance.now()
    }

    // The unit sends every change on its own, so the connect-time values query is enough and the
    // ACDevice refresh timers (15 min idle, 28 s while running) are not armed.
    setQueryInterval() {}

    private compressorRunning: boolean | undefined

    private get experimentalFeaturesEnabled() {
        return process.env.RETHINK_EXPERIMENTAL_PAC_DEVICE === this.id
    }

    onData(buf: Buffer) {
        if (
            this.experimentalFeaturesEnabled &&
            buf.length === 307 &&
            buf.readUInt32BE(2) === 0x04000000 &&
            buf[6] === 0xa8 &&
            buf[10] === 0xff &&
            crc16(buf.subarray(2)) === 0
        ) {
            const flag = buf[160] // #122 reference frame layout; not a portable TLV field.
            if (this.getPowerTLV() === 1 && (flag === 0 || flag === 1)) {
                this.compressorRunning = flag === 1
                this.updateClimateAction()
            }
            return
        }
        super.onData(buf)
    }

    processTLV(tlvArray: TLV[]) {
        if (!this.experimentalFeaturesEnabled) return super.processTLV(tlvArray)
        const reportedPower = tlvArray.find(({ t }) => t === T.POWER)?.v
        if (reportedPower === 0 || (reportedPower === 1 && this.getPowerTLV() !== 1)) {
            this.compressorRunning = undefined
        }
        super.processTLV(tlvArray)
        if (this.config) {
            const { added, addedTags } = addExperimentalPACControls(this, this.config)
            if (added) this.publishConfig()
            for (const tag of addedTags) this.processKeyValue(tag, this.raw_clip_state[tag])
            this.updateClimateAction()
        }
    }

    updateClimateAction() {
        if (!this.experimentalFeaturesEnabled) return super.updateClimateAction()
        const { COOL, DRY, FAN } = OP_MODES
        const power = this.getPowerTLV()
        const mode = this.getBaseModeTLV()
        if (power === 0) return this.publishProperty('climate-action', 'off')
        if (power !== 1) return
        if (mode === FAN) return this.publishProperty('climate-action', 'fan')
        if (mode !== COOL && mode !== DRY) return this.publishProperty('climate-action', undefined)
        if (this.compressorRunning === undefined) {
            if (this.getIDUActionRunningTLVNum() != null) return super.updateClimateAction()
            return this.publishProperty('climate-action', undefined)
        }
        this.publishProperty('climate-action', this.compressorRunning ? (mode === COOL ? 'cooling' : 'drying') : 'idle')
    }

    addClimateFields(config: DeviceDiscovery) {
        super.addClimateFields(config)

        const climate = config.components.climate as ClimateComponent
        climate.fan_modes = FAN_SPEEDS.options.filter((fan) => this.caps.fans.includes(FAN_SPEEDS.unmap(fan)!))

        const fan = this.fields_by_id[T.WIND_STRENGTH]
        fan.read_xform = (raw) => FAN_SPEEDS.map(fanLevel(raw))
        fan.write_xform = (val) => {
            const level = FAN_SPEEDS.unmap(val)
            // the appliance expects the level duplicated across both bytes
            return level === undefined ? null : level * 0x0101
        }
    }

    addFeatures(config: DeviceDiscovery) {
        // Swing and the filter work differently here. Of comfort, racMode advertises only Low heating,
        // although the unit has no heating.
        for (const feature of DEFAULT_FEATURES) if (![swing, mFilter, comfort].includes(feature)) feature(this, config)

        // The -60 W correction of the wall units does not hold here, where readings as low as 32 W occur
        // while running. The tag reads 0 whenever the unit is off.
        const power = this.fields_by_id[T.POWER_METER]
        if (power) power.read_xform = undefined

        // This model reports a countdown in minutes, independently of the auto-dry preference.
        const remaining = this.fields_by_id[T.AUTODRY_REMAIN]
        if (config.components.autodryremain && remaining) {
            Object.assign(config.components.autodryremain, { device_class: 'duration', unit_of_measurement: 'min' })
            const autoDryRunning = {
                platform: 'binary_sensor',
                unique_id: '$deviceid-autodryrunning',
                state_topic: '$this/autodryrunning',
                name: 'Auto dry running',
                device_class: 'running',
                entity_category: 'diagnostic',
            }
            config.components.autodryrunning = autoDryRunning
            const read = remaining.read_callback
            remaining.read_callback = (minutes) => {
                this.publishProperty('autodryrunning', Number(minutes) > 0 ? 'ON' : 'OFF')
                return read?.(minutes) ?? true
            }
        }

        this.addSwing(config)
        this.addWindMode(config)
        this.addFilter(config)
        if (this.experimentalFeaturesEnabled) addExperimentalPACControls(this, config)

        addSelectField(
            this,
            config,
            HUMAN_SENSE,
            'human_sense',
            'Human sense',
            'mdi:human',
            HUMAN_SENSE_MODES.options,
            HUMAN_SENSE_MODES,
        )
        addConfigSwitchField(this, config, SMART_CARE, 'smartcare', 'Smart care', 'mdi:chip')

        // no write was captured for it
        const smartGuide = {
            platform: 'binary_sensor',
            unique_id: '$deviceid-smartguide',
            name: 'Smart guide',
            entity_category: 'diagnostic',
        }
        config.components.smartguide = smartGuide
        this.addField(config, {
            id: SMART_GUIDE,
            name: '',
            comp: 'smartguide',
            writable: false,
            read_xform: (raw) => (raw ? 'ON' : 'OFF'),
        })

        // the overall grade the panel shows next to the PM readings
        const airQuality = {
            platform: 'sensor',
            unique_id: '$deviceid-air_quality',
            name: 'Air quality',
            icon: 'mdi:weather-hazy',
            device_class: 'enum',
            options: AIR_QUALITY_GRADES.options,
        }
        config.components.air_quality = airQuality
        this.addField(config, {
            id: AIR_QUALITY,
            name: '',
            comp: 'air_quality',
            writable: false,
            read_xform: (raw) => AIR_QUALITY_GRADES.map(raw),
        })

        for (const [id, name, desc] of [
            [PM1, 'pm1', 'PM1.0'],
            [PM25, 'pm25', 'PM2.5'],
            [PM10, 'pm10', 'PM10'],
        ] as const) {
            const pm = {
                platform: 'sensor',
                unique_id: '$deviceid-' + name,
                name: desc,
                device_class: name,
                unit_of_measurement: 'µg/m³',
                state_class: 'measurement',
                suggested_display_precision: 0,
            }
            config.components[name] = pm
            this.addField(config, { id, name: '', comp: name, writable: false })
        }
    }

    /** Vertical: swing on/off (SWING_V_ON). Horizontal: each vane's swing (SWING_H_ON). */
    addSwing(config: DeviceDiscovery) {
        Object.assign(
            config.components.climate,
            climateSwing({
                topicPrefix: '$this/climate-',
                swing: SWING_V.options,
                swingH: SWING_H.options,
            }),
        )

        this.addField(config, {
            id: T.SWING_V_ON,
            name: 'swing_mode',
            comp: 'climate',
            read_xform: (raw) => SWING_V.map(raw),
            write_xform: (val) => SWING_V.unmap(val),
        })
        this.addField(config, {
            id: T.SWING_H_ON,
            name: 'swing_horizontal_mode',
            comp: 'climate',
            read_xform: (raw) => SWING_H.map(raw),
            write_xform: (val) => SWING_H.unmap(val),
        })
    }

    /**
     * Cool power (COOL_POWER) and Long power (LONG_POWER) are one selector in the app, and the wire
     * agrees: Cool power is written as COOL_POWER alone, Long power as a fan write of its speed (9),
     * and off as a fan write of high, for both. No write of either tag to 0 was seen.
     */
    addWindMode(config: DeviceDiscovery) {
        const windMode = {
            platform: 'select',
            unique_id: '$deviceid-wind_mode',
            name: 'Wind mode',
            icon: 'mdi:wind-power',
            options: WIND_MODES,
            entity_category: 'config',
        }
        config.components.wind_mode = windMode
        const publish = () => {
            const mode = this.raw_clip_state[COOL_POWER]
                ? 'cool power'
                : this.raw_clip_state[LONG_POWER]
                  ? 'long power'
                  : 'off'
            this.publishProperty('wind_mode-', mode)
            return false
        }
        this.addField(config, {
            id: COOL_POWER,
            name: '',
            comp: 'wind_mode',
            read_callback: publish,
            write_xform: (val) => {
                if (val === 'cool power') return 1
                const fan = FAN_SPEEDS.unmap(val === 'long power' ? val : 'high')!
                this.writeField(this.fields_by_id[T.WIND_STRENGTH], fan * 0x0101)
                return null
            },
        })
        // no topics of its own: published as wind_mode
        this.addField(config, { id: LONG_POWER, name: 'longpower', comp: 'wind_mode', read_callback: publish }, false)
    }

    /** Filter time in service and its rated life, as reported in the state frames. */
    addFilter(config: DeviceDiscovery) {
        const hours = { device_class: 'duration', unit_of_measurement: 'h' }
        addOptionalSensorField(this, config, FILTER_USED, 'filterused', 'Filter used time', 'mdi:air-filter', hours)
        addOptionalSensorField(this, config, T.FILTER_LIFE, 'filterlife', 'Filter life time', 'mdi:air-filter', hours)
    }
}
