// On/off comfort functions the unit only accepts in some modes, and ends itself on a mode change: AI
// Air, Soft Air, Low heating. Not remembered.
import type ACDevice from '../ac_device'
import type { ClimateComponent, DeviceDiscovery } from '@/cloud/homeassistant'
import { OP_MODES } from '../enums'
import { ON_OFF } from '../tlv_entities'
import * as T from '../tags'

const { COOL, FAN, HEAT } = OP_MODES

export function comfort(dev: ACDevice, config: DeviceDiscovery) {
    const caps = dev.caps

    // wMode AI_AIR cool/heat. 1 = on in either mode.
    if (caps.has('wMode', T.WMODE_AI_AIR)) {
        const req = dev.runningIn('AC on, in Cooling or Heating', [COOL, HEAT])
        dev.modeGate.addField(
            config,
            T.AI_AIR,
            'aiair',
            { name: 'AI Air', icon: 'mdi:robot-outline' },
            ON_OFF,
            false,
            req,
        )
        dev.descriptions.add(
            config,
            'aiair',
            'AI Air: fan speed and airflow direction adjust automatically to reach the set temperature quickly. ' +
                'Changing the mode or starting Jet ends it.',
            req.text,
        )
    }

    // Soft Air: no caps bit known, offered when the unit reports the tag. The other bits are kept. The
    // unit drops the fan to low while it is on and restores it afterwards.
    if (dev.raw_clip_state[T.SOFT_AIR] != null) {
        const req = dev.runningIn('AC on, in Cooling or Fan', [COOL, FAN])
        dev.modeGate.addField(
            config,
            T.SOFT_AIR,
            'softair',
            { name: 'Soft Air', icon: 'mdi:weather-windy' },
            {
                write_xform: (val) =>
                    (dev.raw_clip_state[T.SOFT_AIR] & ~T.SOFT_AIR_BIT) | (val === 'ON' ? T.SOFT_AIR_BIT : 0),
                read_xform: (raw) => (raw & T.SOFT_AIR_BIT ? 'ON' : 'OFF'),
            },
            false,
            req,
        )
        dev.descriptions.add(
            config,
            'softair',
            'Soft Air: directs the airflow upwards so you stay cool without feeling a draft. The fan runs low ' +
                'while it is on. Changing the mode ends it.',
            req.text,
        )
    }

    // racMode AC_MAIN_LH_TITLE_W: wMode.lowHeating
    if (caps.has('racMode', T.RAC_MODE_LOW_HEATING)) {
        const heatOnly = dev.runningIn('AC on, in Heating', [HEAT])
        const climate = config['components']['climate'] as ClimateComponent
        climate.preset_modes = [...(climate.preset_modes ?? []), 'low_heating']

        dev.modeGate.addField(
            config,
            T.LOW_HEATING,
            'lowheating',
            { name: 'Low heating', icon: 'mdi:snowflake-thermometer' },
            ON_OFF,
            false,
            heatOnly,
        )
        dev.descriptions.add(
            config,
            'lowheating',
            'Low Heating (LH): keeps the room at about 10 °C so nothing freezes while you are away. ' +
                'Changing the temperature, fan speed or mode cancels it.',
            heatOnly.text,
        )

        dev.addField(config, {
            name: 'preset_mode',
            comp: 'climate',
            write_xform: (val) => (val === 'low_heating' ? 1 : 0),
            write_callback: (raw) => {
                if (raw === 1) {
                    if (dev.getPowerTLV() !== 1 || dev.getModeTLV() !== HEAT) dev.writeMode(HEAT)
                    if (dev.raw_clip_state[T.LOW_HEATING] !== 1) dev.setProperty('lowheating-', 'ON')
                } else if (dev.raw_clip_state[T.LOW_HEATING] === 1) {
                    dev.setProperty('lowheating-', 'OFF')
                }
                return false
            },
        })

        const lowHeatingActive = () =>
            dev.getPowerTLV() === 1 && dev.getModeTLV() === HEAT && dev.raw_clip_state[T.LOW_HEATING] === 1

        const temp = dev.fields_by_id[T.TEMP_TARGET]
        const tempRead = temp.read_xform!
        const tempWrite = temp.write_xform!
        temp.read_xform = (raw) => (lowHeatingActive() ? 'None' : tempRead(raw))
        temp.write_xform = (val) => (lowHeatingActive() ? null : tempWrite(val))

        const lowHeat = dev.fields_by_id[T.LOW_HEATING]
        const lowHeatRead = lowHeat.read_xform!
        lowHeat.read_xform = (raw) => {
            const val = lowHeatRead(raw)
            const active = lowHeatingActive()
            dev.publishProperty('climate-preset_mode', active ? 'low_heating' : 'none')
            const rawTemp = dev.raw_clip_state[T.TEMP_TARGET]
            if (active) dev.publishProperty('climate-temperature', 'None')
            else if (rawTemp != null) dev.publishProperty('climate-temperature', tempRead(rawTemp))
            return val
        }

        const mode = dev.fields_by_id[T.OP_MODE]
        const modeRead = mode.read_xform!
        mode.read_xform = (raw) => {
            const val = modeRead(raw)
            if (val !== 'heat' && dev.raw_clip_state[T.LOW_HEATING] === 1)
                dev.publishProperty('climate-preset_mode', 'none')
            return val
        }
    }
}
