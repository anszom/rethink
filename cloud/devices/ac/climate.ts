// The HA entities every AC driver publishes the same way, whatever its protocol.
import type { ClimateComponent } from '../../homeassistant'

export type ClimateOptions = {
    /** prepended to each property name to make its topic, e.g. '$this/' */
    topicPrefix: string
    /** HA modes, 'off' included; leave out to get HA's default list */
    modes?: string[]
    fans: string[]
    swing?: string[]
    swingH?: string[]
    step: number
    precision: number
    range: [min: number, max: number]
}

const topics = (topicPrefix: string, name: string) => ({
    [name + '_state_topic']: topicPrefix + name,
    [name + '_command_topic']: topicPrefix + name + '/set',
})

/** The swing part of the `climate` component, to merge into one built without it. */
export function climateSwing(opts: Pick<ClimateOptions, 'topicPrefix' | 'swing' | 'swingH'>) {
    return {
        ...(opts.swing ? { swing_modes: opts.swing, ...topics(opts.topicPrefix, 'swing_mode') } : {}),
        ...(opts.swingH
            ? { swing_horizontal_modes: opts.swingH, ...topics(opts.topicPrefix, 'swing_horizontal_mode') }
            : {}),
    }
}

/** The `climate` component, with the state and command topics of its properties. */
export function climateComponent(opts: ClimateOptions): ClimateComponent & Record<string, unknown> {
    return {
        platform: 'climate',
        unique_id: '$deviceid-climate',
        name: null,
        temperature_unit: 'C',
        temp_step: opts.step,
        precision: opts.precision,
        min_temp: opts.range[0],
        max_temp: opts.range[1],
        ...(opts.modes ? { modes: opts.modes } : {}),
        ...topics(opts.topicPrefix, 'mode'),
        current_temperature_topic: opts.topicPrefix + 'current_temperature',
        ...topics(opts.topicPrefix, 'temperature'),
        fan_modes: opts.fans,
        ...topics(opts.topicPrefix, 'fan_mode'),
        ...climateSwing(opts),
    }
}

const configSwitch = (name: string, desc: string, icon: string) => ({
    platform: 'switch',
    unique_id: '$deviceid-' + name,
    name: desc,
    icon: icon,
    entity_category: 'config',
    optimistic: true,
})

/** The Jet switch; given the modes the unit has Jet in, they are named ('Jet cool/heat'). */
export function jetComponent(modes?: { cool: boolean; heat: boolean }) {
    const desc = modes
        ? 'Jet ' + (modes.cool ? 'cool' : '') + (modes.cool && modes.heat ? '/' : '') + (modes.heat ? 'heat' : '')
        : 'Jet'
    return configSwitch('jet', desc, 'mdi:wind-power')
}

/** The instantaneous power reading (W), as reported by the unit itself. */
export const powerComponent = () => ({
    platform: 'sensor',
    unique_id: '$deviceid-energy_current',
    state_topic: '$this/energy_current',
    name: 'Power',
    device_class: 'power',
    unit_of_measurement: 'W',
    state_class: 'measurement',
    suggested_display_precision: 0,
})

/* Same desc as in lg_thinq */
export const airPurifyComponent = () => configSwitch('airclean', 'Air purify', 'mdi:air-purifier')
