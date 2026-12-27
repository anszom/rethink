import HADevice from './base'
import { Device as Thinq1Device } from '../thinq1/device'
import { type Connection } from '../homeassistant'
import { allowExtendedType } from '@/util/casting'
import { type Metadata } from '../thinq'
import { Enum } from '@/util/enum'
import { FAN_MODES, MODES, SWING_H_MODES, SWING_MODES } from './ac/enums'
import { airPurifyComponent, climateComponent, jetComponent, powerComponent } from './ac/climate'
import T1Device from './t1_device'

type Status = Record<string, string>

// The whole-unit power is not part of the status push, it has to be asked for (the reply has the same
// envelope as a status push)
const POWER_QUERY = { Cmd: 'Config', CmdOpt: 'Get', Value: 'InOutInstantPower', Format: 'B64', Data: '' }
const POWER_QUERY_INTERVAL = 30_000
// Not every unit is known to answer. If it never does, stop asking and never expose the entity
const POWER_QUERY_MAX_UNANSWERED = 3

export default class Device extends T1Device {
    lastStatus: Status | undefined
    private readonly reported = new Set<string>()
    private powerTimer: ReturnType<typeof setInterval> | undefined
    private powerQueriesUnanswered = 0
    private powerExposed = false

    constructor(HA: Connection, thinq: Thinq1Device, meta: Metadata) {
        super(HA, thinq, meta)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Air Conditioner' }),
                components: {
                    climate: climateComponent({
                        topicPrefix: '$this/',
                        modes: ['off', ...MODES.options],
                        fans: FAN_MODES.options,
                        swing: SWING_MODES.options,
                        swingH: SWING_H_MODES.options,
                        step: 1,
                        precision: 0.5,
                        range: [18, 30],
                    }),
                    jet: { ...jetComponent(), state_topic: '$this/jet', command_topic: '$this/jet/set' },
                    airclean: {
                        ...airPurifyComponent(),
                        state_topic: '$this/airclean',
                        command_topic: '$this/airclean/set',
                    },
                },
            }),
        )
    }

    onStatus(packet: Buffer) {
        let status: Status
        try {
            status = JSON.parse(packet.toString('utf-8'))
        } catch {
            return
        }
        if (typeof status?.InOutInstantPower === 'string') return this.onPower(status.InOutInstantPower)
        if (typeof status?.Operation !== 'string') return
        // The first pushes after subscribing have every field zeroed; a setpoint of 0 cannot occur otherwise.
        if (status.TempCfg === '0') return
        this.lastStatus = status

        const running = status.Operation !== '0'
        this.publishProperty('mode', running ? this.label(MODES, status.OpMode, 'OpMode') : 'off')
        this.publishProperty('current_temperature', Number(status.TempCur))
        this.publishProperty('temperature', Number(status.TempCfg))
        this.publishProperty('fan_mode', this.label(FAN_MODES, status.WindStrength, 'WindStrength'))
        this.publishProperty('swing_mode', this.label(SWING_MODES, status.WDirVStep, 'WDirVStep'))
        this.publishProperty('swing_horizontal_mode', this.label(SWING_H_MODES, status.WDirHStep, 'WDirHStep'))
        this.publishProperty('jet', status.Jet === '1' ? 'ON' : 'OFF')
        this.publishProperty('airclean', status.AirClean === '1' ? 'ON' : 'OFF')
    }

    start() {
        super.start()
        clearInterval(this.powerTimer)
        this.powerTimer = setInterval(() => this.queryPower(), POWER_QUERY_INTERVAL)
    }

    drop() {
        clearInterval(this.powerTimer)
        this.powerTimer = undefined
        super.drop()
    }

    private queryPower() {
        if (!this.powerExposed && this.powerQueriesUnanswered >= POWER_QUERY_MAX_UNANSWERED) {
            clearInterval(this.powerTimer)
            this.powerTimer = undefined
            return
        }
        this.powerQueriesUnanswered++
        this.stream.send({ ...POWER_QUERY })
    }

    // The reading has an offset of about 50 W: a switched-off unit reads 50 W, while its real idle consumption is
    // around 4 W. The same correction as for the single-split TLV units is applied, see ac/features/power_meter.ts.
    // Multi-split units, for which the TLV variant skips it, cannot be told apart here.
    private onPower(raw: string) {
        const reading = Number(raw)
        if (raw.trim() === '' || !Number.isFinite(reading)) return
        this.powerQueriesUnanswered = 0

        if (!this.powerExposed) {
            // A unit without the meter may keep answering with 0. Only a positive reading proves that there is one.
            if (reading <= 0) return
            this.powerExposed = true
            const config = this.config!
            this.setConfig({ ...config, components: { ...config.components, energy_current: powerComponent() } })
        }
        this.publishProperty('energy_current', Math.max(5, reading - 60))
    }

    private label(table: Enum<string>, raw: string | undefined, field: string) {
        if (raw === undefined) return undefined
        const mapped = table.map(Number(raw))
        if (mapped === undefined && !this.reported.has(field + raw)) {
            this.reported.add(field + raw)
            this.log(`unmapped ${field} value ${raw}`)
        }
        return mapped
    }

    private control(key: string, value: number | string) {
        this.sendCommand({ CmdOpt: 'Set', Value: { [key]: String(value) }, Format: 'B64', Data: '' })
    }

    setProperty(prop: string, mqttValue: string) {
        switch (prop) {
            case 'mode': {
                if (mqttValue === 'off') return this.control('Operation', 0)
                const mode = MODES.unmap(mqttValue)
                if (mode === undefined) return
                // OpMode alone is ignored while the unit is off. After a reconnect it takes a while (18 s observed)
                // until the unit reports whether it is.
                if (!this.lastStatus || this.lastStatus.Operation === '0') this.control('Operation', 1)
                return this.control('OpMode', mode)
            }
            case 'temperature':
                return this.control('TempCfg', Math.round(Number(mqttValue)))
            case 'fan_mode': {
                const fan = FAN_MODES.unmap(mqttValue)
                if (fan !== undefined) this.control('WindStrength', fan)
                return
            }
            case 'swing_mode': {
                const step = SWING_MODES.unmap(mqttValue)
                if (step !== undefined) this.control('WDirVStep', step)
                return
            }
            case 'swing_horizontal_mode': {
                const step = SWING_H_MODES.unmap(mqttValue)
                if (step !== undefined) this.control('WDirHStep', step)
                return
            }
            case 'jet':
                return this.control('Jet', mqttValue === 'ON' ? 1 : 0)
            case 'airclean':
                return this.control('AirClean', mqttValue === 'ON' ? 1 : 0)
            default:
                console.warn(`Unknown property ${prop}`)
        }
    }
}
