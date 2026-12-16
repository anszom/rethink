import { readFileSync } from 'node:fs'
import * as mqtt from 'mqtt'
import { TypedEmitter } from 'tiny-typed-emitter'
import { HAConfig } from '@/util/config'
import log from '@/util/logging'

// Notes on availability topic handling:
// 1. We want HA to be able to tell if a device is available.
// 2. When rethink stops, all devices should turn "offline"
// 3. But we can register only a single LWT topic at the MQTT broker
// 4. We define two availability topics. One per-device, the other - global
// 5. In a previous attempt, we had used availablility_mode: latest, and published all availability
// 	  messages with retain=off. This had one flaw: if HA was not already subscribed to the per-device
//    topic, it would miss the message and display the device as "offline" until it reconnected.
// 6. If we publish the per-device availability message with retain=true, then HA will received it
//    once it subscribes. It will also mean that these messages can survive from one `rethink` run
//	  to another. This would cause these "phatom" devices to appear "online" as soon as the new
//	  `rethink` instance starts.
// 7. To solve this, we subscribe to the availability topics and clean up all the retained "online"
// 	  messages on startup.

function recursiveReplace(obj: unknown, replacements: Record<string, string>): unknown {
    if (Array.isArray(obj)) {
        return obj.map((v) => recursiveReplace(v, replacements))
    } else if (obj === null) {
        return null
    } else if (typeof obj === 'object') {
        return Object.fromEntries(
            Object.entries(obj as object).map(([key, value]) => [key, recursiveReplace(value, replacements)]),
        )
    } else if (typeof obj === 'string') {
        let str: string = obj
        for (let pattern in replacements) {
            str = str.replaceAll(pattern, replacements[pattern])
        }
        return str
    } else return obj
}

// TLS options for an mqtts:// broker: a CA to verify the broker with, and a certificate to present to a
// broker that asks for one. All optional, the files are read once at startup.
export function brokerTlsOptions(config: HAConfig): Pick<mqtt.IClientOptions, 'ca' | 'cert' | 'key'> {
    if (Boolean(config.mqtt_cert_file) !== Boolean(config.mqtt_key_file))
        throw new Error('mqtt_cert_file and mqtt_key_file must be set together')

    const options: Pick<mqtt.IClientOptions, 'ca' | 'cert' | 'key'> = {}
    if (config.mqtt_ca_file) options.ca = readFileSync(config.mqtt_ca_file)
    if (config.mqtt_cert_file) options.cert = readFileSync(config.mqtt_cert_file)
    if (config.mqtt_key_file) options.key = readFileSync(config.mqtt_key_file)
    return options
}

type ConnectionEvents = {
    discovery: () => void
    setProperty: (id: string, key: string, value: string) => void
    statusChanged: (status: boolean) => void
}

export class Connection extends TypedEmitter<ConnectionEvents> {
    client: mqtt.MqttClient
    isConnected: boolean = false

    // record for which devices we have published the availability topic during this connection
    readonly publishedAvailability = new Set<string>()

    constructor(readonly config: HAConfig) {
        super()

        // mqtt module has builtin reconnection support
        this.client = mqtt.connect(this.config.mqtt_url, {
            will: {
                topic: config.rethink_prefix + '/availability',
                payload: Buffer.from('offline'),
                retain: true,
            },
            username: this.config.mqtt_user,
            password: this.config.mqtt_pass,
            ...brokerTlsOptions(this.config),
        })
        this.client.on('connect', this.connected.bind(this))
        this.client.on('close', this.disconnected.bind(this))
        this.client.on('message', this.received.bind(this))
        // mqtt.js emits 'error' for connection failures (bad credentials, unreachable broker,
        // TLS issues) - an unhandled 'error' event throws per Node's EventEmitter semantics,
        // which would crash the whole process over a problem the client's own built-in
        // reconnection is already set up to handle. Just log; 'close'/reconnect take it from there.
        this.client.on('error', (err) => log('status', `HA mqtt error: ${err.message}`))
    }

    connected() {
        this.publishedAvailability.clear()
        log('status', 'HA mqtt connection established')
        this.isConnected = true

        // homeassistant/status
        this.client.subscribe(this.config.discovery_prefix + '/status')
        // rethink/ID/PROPERTY/set, most devices use single-segment property names.
        this.client.subscribe(this.config.rethink_prefix + '/+/+/set')
        // Two-in-one devices (e.g. washer+dryer) namespace by unit: rethink/ID/UNIT/PROPERTY/set
        this.client.subscribe(this.config.rethink_prefix + '/+/+/+/set')

        this.client.subscribe(this.config.rethink_prefix + '/+/availability')
        this.client.publish(this.config.rethink_prefix + '/availability', Buffer.from('online'), { retain: true })

        this.emit('discovery')
        this.emit('statusChanged', true)
    }

    disconnected() {
        this.isConnected = false
        log('status', 'HA mqtt connection lost')
        this.emit('statusChanged', false)
    }

    received(topic: string, message: Buffer, packet: mqtt.IPublishPacket) {
        try {
            if (topic === this.config.discovery_prefix + '/status' && message.toString('utf-8') === 'online') {
                log('status', 'HA online, starting discovery process')
                this.emit('discovery')
            }

            if (topic.startsWith(this.config.rethink_prefix + '/')) {
                const pathelements = topic.substring(this.config.rethink_prefix.length + 1).split('/')
                // rethink/ID/PROPERTY/set (single-segment) or rethink/ID/UNIT/PROPERTY/set (two-in-one devices)
                // prop is everything between the ID and the trailing /set, joined back with /
                if (pathelements.length >= 3 && pathelements[pathelements.length - 1] === 'set') {
                    const id = pathelements[0]
                    const prop = pathelements.slice(1, -1).join('/')
                    this.emit('setProperty', id, prop, message.toString('utf-8'))
                }

                // rethink/+/availability
                // only for retained deliveries. Packets delivered in real-time will not be caught by this
                if (
                    pathelements.length === 2 &&
                    pathelements[1] === 'availability' &&
                    message.toString('utf-8') === 'online' &&
                    packet.retain
                ) {
                    // clear any retained availability topic, but only if we hadn't published a message on that topic yet
                    if (!this.publishedAvailability.has(pathelements[0]))
                        this.client.publish(topic, 'offline', { retain: true })
                }
            }
        } catch (err) {
            console.warn(`Error processing MQTT packet: ${err}`)
        }
    }

    publishConfig(id: string, config: DeviceDiscovery) {
        const discoveryTopic = `${this.config.discovery_prefix}/device/rethink/${id}`
        const deviceTopic = `${this.config.rethink_prefix}/${id}`
        const replacements = {
            $this: deviceTopic,
            $rethink: this.config.rethink_prefix,
            $deviceid: id,
        }
        const configPayload = JSON.stringify(recursiveReplace(config, replacements))
        log('publish', configPayload)
        // Unlike publishProperty() below, this never set retain - meaning if HA's MQTT
        // connection isn't already subscribed at the exact instant this publishes (e.g. HA is
        // still starting up when rethink-cloud boots), discovery is silently lost with no
        // retained message for HA to pick up once it does connect. Discovery is exactly what
        // retained messages are for.
        this.client.publish(discoveryTopic + '/config', configPayload, { retain: true })
    }

    publishProperty(
        id: string,
        property: string,
        value: string | number | undefined,
        options?: mqtt.IClientPublishOptions,
    ) {
        if (!options) options = { retain: true } // FIXME?

        if (typeof value === 'number') value = value.toString()
        if (value === undefined) value = 'None' // special case, always accepted by HA, shows up as 'unknown'

        const deviceTopic = `${this.config.rethink_prefix}/${id}`
        if (property === 'availability') this.publishedAvailability.add(id)

        log('publish', id, property, value)
        this.client.publish(deviceTopic + '/' + property, value, options)
    }
}

export type DeviceInfo = {
    identifiers: string | string[]
    manufacturer?: string
    model?: string
    sw_version?: string
    name?: string
}

export type OriginInfo = {
    name: string
    support_url?: string
    sw_version?: string
}

export type AvailabilityInfo = {
    topic: string
}

const TOMBSTONE = Symbol('tombstone')
export type Tombstone = { platform: string; [TOMBSTONE]: true }
// Withdraws a component that shipped in an earlier release; HA removes it on seeing only `platform`.
// JSON.stringify will omit symbols.
export const tombstone = (platform: string): Tombstone => ({ platform, [TOMBSTONE]: true })

export type ComponentInfo = {
    name?: string | null
    platform: string
    unique_id: string
    // Home Assistant 2026.9 deprecated `object_id` in favour of `default_entity_id`. Declaring it
    // lets a device fix its entity ids explicitly instead of relying on the name-derived default.
    default_entity_id?: string
}

export type DeviceDiscovery = {
    device: DeviceInfo
    origin: OriginInfo
    availability?: AvailabilityInfo[]
    availability_mode?: 'all' | 'any' | 'latest'
    components: Record<string, ComponentInfo | Tombstone>
}

export type ClimateComponent = ComponentInfo & {
    platform: 'climate'
    action_topic?: string
    temperature_unit?: 'C' | 'F'
    temp_step?: number
    precision?: number
    min_temp?: number
    max_temp?: number
    modes?: string[]
    fan_modes?: string[]
    swing_modes?: string[]
    swing_horizontal_modes?: string[]
    preset_modes?: string[]
}

export type HumidifierComponent = ComponentInfo & {
    platform: 'humidifier'
    device_class?: 'dehumidifier' | 'humidifier'
    modes?: string[]
    min_humidity?: number
    max_humidity?: number
    current_humidity_topic?: string
}
