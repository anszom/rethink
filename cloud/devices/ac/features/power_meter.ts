// The power reading (0x2b3) and the energy counter (0x232).
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import * as T from '../tags'

export function powerMeter(dev: ACDevice, config: DeviceDiscovery) {
    // accumMode is what makes the ThinQ app show its energy widgets; units with a MOMENTARY mode
    // report their power in POWER_METER (others, e.g. most multi-split IDUs, report 0)
    const accumMode = dev.caps.accumMode
    if (!(accumMode & (T.ACCUM_MOMENTARY_INOUTDOOR | T.ACCUM_MOMENTARY_OUTDOOR))) return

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
    dev.addField(config, {
        id: T.POWER_METER,
        name: '',
        comp: 'energy_current',
        writable: false,
        read_xform: accumMode & T.ACCUM_MOMENTARY_OUTDOOR ? undefined : (raw) => Math.max(5, raw - 60),
    })
}

export function energyMeter(dev: ACDevice, config: DeviceDiscovery) {
    if (!dev.caps.has('accumMode', T.ACCUM_ACCUMULATE_INDOOR) || dev.raw_clip_state[T.ENERGY_ACCUM] == null) return

    // restarts from 0 when the unit is switched on (LP1419IVSM)
    const energyTotal = {
        platform: 'sensor',
        unique_id: '$deviceid-energy_total',
        name: 'Energy',
        device_class: 'energy',
        unit_of_measurement: 'Wh',
        state_class: 'total_increasing',
    }
    config['components']['energy_total'] = energyTotal
    dev.addField(config, { id: T.ENERGY_ACCUM, name: '', comp: 'energy_total', writable: false })
}
