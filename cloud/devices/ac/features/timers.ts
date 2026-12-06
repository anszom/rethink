// The sleep timer (0x21a) and the relative turn-on/turn-off timers (0x21c/0x21b).
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { addTimerField } from '../tlv_entities'
import * as T from '../tags'

export function timers(dev: ACDevice, config: DeviceDiscovery) {
    const caps = dev.caps
    const reserve = caps.reserve

    // SLEEP_TIMER_12H without SLEEP_TIMER on some window and portable units
    if (reserve & (T.RESERVE_SLEEP_TIMER | T.RESERVE_SLEEP_TIMER_12H)) {
        // the ThinQ app's limit for each bit
        const hours = dev.profile.sleepTimerHours ?? (caps.has('reserve', T.RESERVE_SLEEP_TIMER_12H) ? 12 : 7)
        addTimerField(dev, config, T.SLEEP_TIMER, 'sleeptimer', 'Sleep timer', 'mdi:bed-clock', hours)

        // can only be set while the AC is on (owner's manuals of the DC12RT and H09S1D)
        const whileOn = dev.runningIn('AC on')
        dev.fields_by_id[T.SLEEP_TIMER].write_callback = () => dev.modeGate.met(whileOn)
        dev.describeFeature(
            config,
            'sleeptimer',
            `Turns the AC off after the set time (up to ${hours} h). In Cooling it raises the ` +
                'temperature by up to 2 °C for a more comfortable sleep.',
            whileOn,
        )
    }

    // ONOFF_TIMER, or TIMEBS_ONOFF: units advertising the latter (H09S1D) accept the same relative timers
    if (reserve & (T.RESERVE_ONOFF_TIMER | T.RESERVE_TIMEBS_ONOFF)) {
        addTimerField(dev, config, T.START_TIMER, 'starttimer', 'Turn-on timer', 'mdi:timer-play', 24)
        addTimerField(dev, config, T.STOP_TIMER, 'stoptimer', 'Turn-off timer', 'mdi:timer-stop', 24)
        for (const name of ['starttimer', 'stoptimer'])
            dev.describeFeature(config, name, 'Turns the AC on or off after the set time (up to 24 h).')
    }
}
