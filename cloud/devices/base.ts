import { type Metadata } from '../thinq'
import type { Connection, DeviceDiscovery } from '../homeassistant'
import log from '@/util/logging'

export default class HADevice {
    config: DeviceDiscovery | undefined

    static config(meta: Metadata, deviceInfo?: object): DeviceDiscovery {
        return {
            availability: [{ topic: '$this/availability' }, { topic: '$rethink/availability' }],
            availability_mode: 'all',
            device: {
                identifiers: '$deviceid',
                manufacturer: 'LG',
                model: meta.modelName,
                sw_version: meta.swVersion,
                ...(deviceInfo || {}),
            },
            origin: {
                name: 'rethink',
                support_url: 'https://github.com/anszom/rethink',
            },
            components: {},
        }
    }

    constructor(
        readonly HA: Connection,
        readonly id: string,
        readonly modelId: string,
    ) {}

    // Logs under the device's model ID, so the `log` config can filter on it
    log(...args: any) {
        log(this.modelId, this.id, ...args)
    }

    setConfig(config: DeviceDiscovery) {
        this.config = config
        this.publishConfig()
    }

    drop() {
        this.HA.publishProperty(this.id, 'availability', 'offline')
    }

    start() {}

    // HA-side
    publishConfig() {
        if (this.config) {
            this.HA.publishProperty(this.id, 'availability', 'online')
            this.HA.publishConfig(this.id, this.config)
        }
    }

    setProperty(prop: string, mqttValue: string) {
        throw new Error('To be overriden')
    }

    publishCache = new Map<string, string | number | undefined>()

    // This deduplicates published values via `publishCache`. Callers can bypass it by calling
    // `this.HA.publishProperty` directly
    publishProperty(prop: string, value: string | number | undefined) {
        // has() first: an undefined value on a never-published property must still go out
        if (this.publishCache.has(prop) && this.publishCache.get(prop) === value) return

        this.publishCache.set(prop, value)
        this.HA.publishProperty(this.id, prop, value)
    }

    // Publishes the config and all known values again: a broker that restarted may have lost the retained ones,
    // and publishProperty() alone would not resend them until they change.
    republish() {
        if (!this.config) return
        this.publishConfig()
        for (const [prop, value] of this.publishCache) this.HA.publishProperty(this.id, prop, value)
    }
}
