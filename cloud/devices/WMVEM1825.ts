import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'
import { Enum } from '@/util/enum'

const STATUS = Enum.of({
    Idle: 0x00,
    Cooking: 0x02,
    Paused: 0x04,
    Done: 0x05,
    'Ready to start': 0x07,
})

export default class Device extends AABBDevice {
    fanSpeed = 0
    lightLevel = 0
    // Models in this family share the status and hood command layouts but differ in vent fan speeds.
    readonly maxFanSpeed: number

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata, maxFanSpeed = 2) {
        super(HA, thinq, false)
        this.maxFanSpeed = maxFanSpeed
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Microwave' }),
                components: {
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATUS.options,
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        name: 'Remaining time',
                        icon: 'mdi:timer-outline',
                        device_class: 'duration',
                        unit_of_measurement: 's',
                    },
                    power_level: {
                        platform: 'sensor',
                        unique_id: '$deviceid-power_level',
                        state_topic: '$this/power_level',
                        name: 'Power level',
                        icon: 'mdi:gauge',
                        unit_of_measurement: '%',
                    },
                    door: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                        device_class: 'door',
                    },
                    fan_power: {
                        platform: 'fan',
                        unique_id: '$deviceid-fan',
                        state_topic: '$this/fan_power',
                        command_topic: '$this/fan_power/set',
                        percentage_state_topic: '$this/fan_speed',
                        percentage_command_topic: '$this/fan_speed/set',
                        speed_range_min: 1,
                        speed_range_max: maxFanSpeed,
                        name: 'Vent fan',
                        icon: 'mdi:fan',
                    },
                    light_power: {
                        platform: 'light',
                        unique_id: '$deviceid-light',
                        state_topic: '$this/light_power',
                        command_topic: '$this/light_power/set',
                        brightness_state_topic: '$this/light_level',
                        brightness_command_topic: '$this/light_level/set',
                        brightness_scale: 2,
                        name: 'Cooktop light',
                        icon: 'mdi:lightbulb',
                    },
                },
            }),
        )
    }

    start() {
        this.send(Buffer.from('f0ed114101000000181a0207080c14191a1e262b30353a00000000000000000000000000', 'hex'))
    }

    private processStatus(rec: Buffer) {
        const state = rec[0]
        // Confirmed independently of target seconds with a 20-second level-5 cook.
        const powerLevel = rec[10]
        const remainingSeconds = rec[15] * 3600 + rec[16] * 60 + rec[17]
        const hood = rec[36]
        const fanSpeed = hood & 0x0f
        const lightLevel = (hood >> 4) & 0x07

        this.publishProperty('status', STATUS.map(state))
        this.publishProperty('remaining_time', remainingSeconds)
        if (powerLevel <= 10) this.publishProperty('power_level', powerLevel * 10)
        if (fanSpeed <= this.maxFanSpeed) {
            this.fanSpeed = fanSpeed
            this.publishProperty('fan_power', fanSpeed > 0 ? 'ON' : 'OFF')
            this.publishProperty('fan_speed', fanSpeed)
        }
        if (lightLevel <= 2) {
            this.lightLevel = lightLevel
            this.publishProperty('light_power', lightLevel > 0 ? 'ON' : 'OFF')
            this.publishProperty('light_level', lightLevel)
        }
    }

    processAABB(buf: Buffer) {
        if (this.processCommonStatus(buf, 0x41, 46, this.processStatus)) return

        // Door changes use a short event packet rather than the regular status record.
        if (
            buf.length === 12 &&
            buf[0] === 0x41 &&
            buf[1] === 0xb2 &&
            buf.subarray(2, 11).equals(Buffer.from('000f070a0103000000', 'hex'))
        ) {
            if (buf[11] === 0 || buf[11] === 1) this.publishProperty('door', buf[11] === 1 ? 'ON' : 'OFF')
        }
    }

    private sendHoodCommand(fanSpeed: number, lightLevel: number) {
        // The microwave beeps on every write, so skip ones that wouldn't change the hood.
        if (fanSpeed === this.fanSpeed && lightLevel === this.lightLevel) return
        this.fanSpeed = fanSpeed
        this.lightLevel = lightLevel

        // The ThinQ app clears the other hood control on every change. Sending the complete
        // desired state avoids that behavior; the combined form was verified on live hardware.
        this.send(
            Buffer.from([
                0xf0,
                0x43,
                0x22,
                0x04,
                this.fanSpeed > 0 ? 1 : 0,
                this.fanSpeed,
                this.lightLevel > 0 ? 1 : 0,
                this.lightLevel,
                0x80,
                0x80,
            ]),
        )
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'fan_power') {
            this.sendHoodCommand(mqttValue === 'ON' ? this.fanSpeed || 1 : 0, this.lightLevel)
        } else if (prop === 'fan_speed') {
            const value = Number(mqttValue)
            if (!Number.isFinite(value)) return
            this.sendHoodCommand(Math.min(this.maxFanSpeed, Math.max(0, Math.round(value))), this.lightLevel)
        } else if (prop === 'light_power') {
            this.sendHoodCommand(this.fanSpeed, mqttValue === 'ON' ? this.lightLevel || 1 : 0)
        } else if (prop === 'light_level') {
            const value = Number(mqttValue)
            if (!Number.isFinite(value)) return
            this.sendHoodCommand(this.fanSpeed, Math.min(2, Math.max(0, Math.round(value))))
        } else {
            console.warn(`Unknown property ${prop}`)
        }
    }
}
