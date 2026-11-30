// Jet (0x323): strong airflow for a while, in the modes the unit advertises it for. The value written
// depends on the mode (1 cool, 2 heat).
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { OP_MODES } from '../enums'
import { jetComponent } from '../climate'
import * as T from '../tags'

const { COOL, HEAT } = OP_MODES

export function jet(dev: ACDevice, config: DeviceDiscovery) {
    const subMode = dev.caps.racSubMode
    const jetCool = !!(subMode & T.RAC_SUBMODE_JET_COOL)
    const jetHeat = !!(subMode & T.RAC_SUBMODE_JET_HEAT)
    if (!jetCool && !jetHeat) return

    const jetModes = [jetCool ? COOL : -1, jetHeat ? HEAT : -1].filter((m) => m >= 0)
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
     * The value needs to be written at each power up in heat/cool mode, but in a separate message:
     * it is remembered and re-sent.
     */
    const req = dev.runningIn(
        jetModes.length === 2 ? 'AC on, in Cooling or Heating' : jetCool ? 'AC on, in Cooling' : 'AC on, in Heating',
        jetModes,
    )
    dev.modeGate.addField(
        config,
        T.JET,
        'jet',
        jetComponent({ cool: jetCool, heat: jetHeat }),
        {
            write_xform: (val) => (val === 'ON' ? jetCode() : 0),
            read_xform: (raw) => (raw !== 0 && raw === jetCode() ? 'ON' : 'OFF'),
        },
        true,
        req,
    )
    dev.descriptions.add(
        config,
        'jet',
        'Jet: strong airflow for 30 minutes to cool or heat the room quickly, then back to the previous setting.',
        req.text,
    )
}
