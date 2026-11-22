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

/** The `climate` component, with the state and command topics of its properties. */
export function climateComponent(opts: ClimateOptions): ClimateComponent & Record<string, unknown> {
    const topics = (name: string, writable = true) => ({
        [name + '_state_topic']: opts.topicPrefix + name,
        ...(writable ? { [name + '_command_topic']: opts.topicPrefix + name + '/set' } : {}),
    })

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
        ...topics('mode'),
        current_temperature_topic: opts.topicPrefix + 'current_temperature',
        ...topics('temperature'),
        fan_modes: opts.fans,
        ...topics('fan_mode'),
        ...(opts.swing ? { swing_modes: opts.swing, ...topics('swing_mode') } : {}),
        ...(opts.swingH ? { swing_horizontal_modes: opts.swingH, ...topics('swing_horizontal_mode') } : {}),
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

/* Same desc as in lg_thinq */
export const airPurifyComponent = () => configSwitch('airclean', 'Air purify', 'mdi:air-purifier')
