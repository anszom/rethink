// Jet (0x323): strong airflow for a while, in the modes the unit advertises it for. The value written
// depends on the mode (1 cool, 2 heat). Units with JET_INDI also have Viraat on the same tag (4), and
// get one select for both.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { OP_MODES } from '../enums'
import { jetComponent } from '../climate'
import * as T from '../tags'

const { COOL, HEAT } = OP_MODES

const VIRAAT = 4

export function jet(dev: ACDevice, config: DeviceDiscovery) {
    const subMode = dev.caps.racSubMode
    const jetCool = !!(subMode & T.RAC_SUBMODE_JET_COOL)
    const jetHeat = !!(subMode & T.RAC_SUBMODE_JET_HEAT)
    const viraat = !!(subMode & T.RAC_SUBMODE_JET_INDI)
    if (!jetCool && !jetHeat && !viraat) return

    // the code Jet has in the current mode, 0 if none
    const jetCode = () => {
        if (jetCool && dev.getModeTLV() === COOL) return 1
        if (jetHeat && dev.getModeTLV() === HEAT) return 2
        return 0
    }

    /*
     * Writing '1' in OFF state seem to immediately power on into the cooling mode, while writing '2'
     * in the OFF state is ignored. Be consistent and only allow enabling Jet mode when running in
     * the right mode.
     *
     * Jet needs to be written again at each power up in heat/cool mode, in a separate message: it is
     * remembered and re-sent. Off is not: the unit comes up without Jet (seen on DualCool), and each
     * re-send beeps.
     */
    const cool = jetCool || viraat
    const modes = [cool ? COOL : -1, jetHeat ? HEAT : -1].filter((m) => m >= 0)
    const req = dev.runningIn(
        modes.length === 2 ? 'AC on, in Cooling or Heating' : cool ? 'AC on, in Cooling' : 'AC on, in Heating',
        modes,
    )
    const jetText =
        'Jet: strong airflow for 30 minutes to cool or heat the room quickly, then back to the previous setting.'

    if (!viraat) {
        dev.modeGate.addField(
            config,
            T.JET,
            'jet',
            jetComponent({ cool: jetCool, heat: jetHeat }),
            {
                write_xform: (val) => (val === 'ON' ? jetCode() : 0),
                read_xform: (raw) => (raw !== 0 && raw === jetCode() ? 'ON' : 'OFF'),
            },
            (val) => val !== 'OFF',
            req,
        )
        dev.descriptions.add(config, 'jet', jetText, req.text)
        return
    }

    // Viraat is tested in Cooling only. The ThinQ app also offers it in Dry and Fan.
    const options = ['off', ...(jetCool || jetHeat ? ['jet'] : []), 'viraat']
    dev.modeGate.addField(
        config,
        T.JET,
        'jet',
        { platform: 'select', name: 'Jet mode', icon: 'mdi:wind-power', options },
        {
            write_xform: (val) => {
                if (val === 'jet') return jetCode() || null
                if (val === 'viraat') return dev.getModeTLV() === COOL ? VIRAAT : null
                return 0
            },
            read_xform: (raw) => (raw === VIRAAT ? 'viraat' : raw !== 0 && raw === jetCode() ? 'jet' : 'off'),
        },
        // Viraat is not known to survive a re-send at power-up; off is not re-sent, as above
        (val) => val === 'jet',
        req,
    )
    dev.descriptions.add(
        config,
        'jet',
        (options.includes('jet') ? jetText + ' ' : '') +
            'Viraat (Cooling only): maximum cooling. Starting it sets 18 °C and a high fan speed and turns the ' +
            'energy limit off; ending it restores none of them. Changing the temperature ends it.',
        req.text,
    )
}
