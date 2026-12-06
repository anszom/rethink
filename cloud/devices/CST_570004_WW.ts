import ACDevice, { DEFAULT_FEATURES } from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { Enum } from '@/util/enum'
import { codeBits } from './ac/caps'
import { climateSwing } from './ac/climate'
import { SWING_MODES } from './ac/enums'
import { jet } from './ac/features/jet'
import { swing } from './ac/features/swing'
import { autodry } from './ac/features/autodry'
import { addConfigSwitchField, addOptionalSensorField, addSelectField } from './ac/tlv_entities'
import * as T from './ac/tags'

// Checked against the ThinQ app with a simulated unit: the commands it sends for each control.

// vane positions; swing itself is SWING_V_ON
const POSITIONS = new Enum(SWING_MODES.entries.filter(([label]) => label !== 'on' && label !== 'off'))
const ON_OFF = Enum.of({ on: 1, off: 0 })
// AUTODRY: the drying time after Cooling or Dry; 255 is the app's "Auto Clean+"
const AUTODRY_TIMES = Enum.of({ off: 0, '10 min': 1, '30 min': 2, '60 min': 3, 'auto clean+': 255 })
const BRIGHTNESS = Enum.of({ off: 100, '50%': 150, '100%': 200 })

/**
 * LG ceiling cassettes (eg. ARNU36GTNA4, ARNU18GTQA4)
 */
export default class Device extends ACDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(
            HA,
            thinq,
            meta,
            {
                tempStep: 0.5,
                overrideCaps: {
                    // reported as 0 2 4 6 7 8, but the app writes 1 for its lowest speed ("Super low")
                    [T.CAPS_FAN_MODES]: codeBits(1, 2, 4, 6, 7, 8),
                },
                // the app's Comfort sleep goes up to 8 h; which caps bit says so is unknown
                sleepTimerHours: 8,
            },
            'LG Ceiling Cassette',
        )
    }

    addFeatures(config: DeviceDiscovery) {
        // The caps advertise Jet, which the app does not offer. Swing and auto dry work differently here.
        for (const feature of DEFAULT_FEATURES) if (![jet, swing, autodry].includes(feature)) feature(this, config)

        this.addSwing(config)
        this.addAutoDry(config)

        addSelectField(
            this,
            config,
            T.DISPLAY_LIGHT,
            'display',
            'Display brightness',
            'mdi:brightness-6',
            BRIGHTNESS.options,
            BRIGHTNESS,
        )
        addConfigSwitchField(this, config, T.COMFORT_COOLING, 'comfortcooling', 'Comfort cooling', 'mdi:snowflake')

        // in tenths of a percent here (811, 850 in the captures), in percent on the wall units
        const humidity = this.fields_by_id[T.HUMIDITY]
        if (humidity) humidity.read_xform = (raw) => raw / 10
    }

    /** Vertical: the vane positions (SWING_V) and swing (SWING_V_ON). Horizontal: swing (SWING_H_ON). */
    addSwing(config: DeviceDiscovery) {
        Object.assign(
            config['components']['climate'],
            climateSwing({
                topicPrefix: '$this/climate-',
                swing: [...POSITIONS.options, 'on'],
                swingH: ON_OFF.options,
            }),
        )

        this.addField(config, {
            id: T.SWING_V,
            name: 'swing_mode',
            comp: 'climate',
            read_xform: (raw) => (this.raw_clip_state[T.SWING_V_ON] ? 'on' : POSITIONS.map(raw)),
            write_xform: (val) => {
                if (val === 'on') {
                    this.writeField(this.fields_by_id[T.SWING_V_ON], 1)
                    return null
                }
                // a position stops the swing (an assumption: the app only sent the position, while not swinging)
                this.raw_clip_state[T.SWING_V_ON] = 0
                return POSITIONS.unmap(val)
            },
            write_attach: [T.SWING_V_ON],
        })
        // no topics of its own: published as swing_mode, written by it
        this.addField(
            config,
            {
                id: T.SWING_V_ON,
                name: 'swing_v_on',
                comp: 'climate',
                read_callback: () => {
                    this.processKeyValue(T.SWING_V, this.raw_clip_state[T.SWING_V])
                    return false
                },
            },
            false,
        )
        this.addField(config, {
            id: T.SWING_H_ON,
            name: 'swing_horizontal_mode',
            comp: 'climate',
            read_xform: (raw) => ON_OFF.map(raw),
            write_xform: (val) => ON_OFF.unmap(val),
        })
    }

    addAutoDry(config: DeviceDiscovery) {
        if (!this.caps.has('racMode', T.RAC_MODE_AUTODRY)) return
        addSelectField(
            this,
            config,
            T.AUTODRY,
            'autodrysetting',
            'Auto dry',
            'mdi:hair-dryer',
            AUTODRY_TIMES.options,
            AUTODRY_TIMES,
        )
        // minutes, as #101 decoded it (30 while set to 60 min); not checked against the app
        addOptionalSensorField(
            this,
            config,
            T.AUTODRY_REMAIN,
            'autodryremain',
            'Auto dry remaining',
            'mdi:hair-dryer-outline',
            {
                device_class: 'duration',
                unit_of_measurement: 'min',
                suggested_display_precision: 0,
            },
        )
        this.describeFeature(
            config,
            'autodrysetting',
            'Dries the inside of the indoor unit after Cooling or Dry, for the selected time.',
        )
    }
}
