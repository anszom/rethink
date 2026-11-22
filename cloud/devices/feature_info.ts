// Feature descriptions, and the availability of entities that only work in some device states.
import type TLVDevice from './tlv_device'
import type { FieldDefinition } from './tlv_device'
import type { ComponentInfo, DeviceDiscovery } from '../homeassistant'
import { allowExtendedType } from '@/util/casting'

/**
 * What the owner's manual says about each feature, published as the `description` and `requires`
 * attributes of its entity. Static: published once, with the config.
 */
export class FeatureDescriptions {
    private readonly info: Record<string, { description: string; requires?: string }> = {}

    has(name: string) {
        return name in this.info
    }

    /** No-op if the entity does not exist. */
    add(config: DeviceDiscovery, name: string, description: string, requires?: string) {
        const comp = config['components'][name] as Record<string, unknown> | undefined
        if (!comp) return
        comp.json_attributes_topic = '$this/' + name + '-attributes'
        this.info[name] = { description, requires }
    }

    publish(dev: TLVDevice) {
        for (const [name, { description, requires }] of Object.entries(this.info))
            dev.publishProperty(
                name + '-attributes',
                JSON.stringify({ description, requires: requires ?? 'nothing, always available' }),
            )
    }
}

/** A set of device states, described for the user. */
export type Requirement<T> = { text: string; allows: (state: T) => boolean }

/**
 * Gates entities on one piece of device state (e.g. an AC's mode, with off as one of the values).
 * Gated entities get an availability topic, so HA greys them out while their requirement is not
 * met. The device calls update() once per report, after all of its values are processed.
 */
export class StateGate<T> {
    private prev: { state: T } | undefined
    private readonly gated: Record<string, Requirement<T>> = {}
    // settings to re-send when the state changes, see addField
    private readonly remembered: { name: string; req: Requirement<T>; value?: string }[] = []

    constructor(
        private readonly dev: TLVDevice,
        private readonly read: () => T,
    ) {}

    /** Whether the current state meets the requirement. */
    met(req: Requirement<T>) {
        return req.allows(this.read())
    }

    /** Adds a per-entity availability topic. No-op if the entity does not exist. */
    gate(config: DeviceDiscovery, name: string, req: Requirement<T>) {
        const comp = config['components'][name] as Record<string, unknown> | undefined
        if (!comp) return
        comp.availability = [
            { topic: '$this/availability' },
            { topic: '$rethink/availability' },
            { topic: '$this/' + name + '-available' },
        ]
        comp.availability_mode = 'all'
        this.gated[name] = req
    }

    publishAvailability() {
        for (const [name, req] of Object.entries(this.gated))
            this.dev.publishProperty(name + '-available', this.met(req) ? 'online' : 'offline')
    }

    update() {
        const state = this.read()
        if (this.prev && this.prev.state === state) return
        this.prev = { state }

        for (const { name, req, value } of this.remembered)
            if (value !== undefined && req.allows(state)) this.dev.setProperty(name + '-', value)
        this.publishAvailability()
    }

    /**
     * A setting that the unit only accepts while the requirement is met, gated as with gate(). Reads
     * outside that state are ignored. With `remember`, the last requested value is re-sent whenever
     * the state changes to one that accepts it (like airclean/energysave).
     */
    addField(
        config: DeviceDiscovery,
        id: number,
        name: string,
        component: Record<string, unknown>,
        xform: Pick<FieldDefinition, 'read_xform' | 'write_xform'>,
        remember: boolean,
        req: Requirement<T>,
    ) {
        const memory = { name, req, value: undefined as string | undefined }
        if (remember) this.remembered.push(memory)

        config['components'][name] = allowExtendedType<ComponentInfo, ComponentInfo & Record<string, unknown>>({
            platform: 'switch',
            unique_id: '$deviceid-' + name,
            entity_category: 'config',
            ...component,
            ...(remember ? { optimistic: true } : {}),
        })
        this.gate(config, name, req)

        this.dev.addField(config, {
            id: id,
            name: '',
            comp: name,
            read_xform: xform.read_xform,
            write_xform: (val) => {
                memory.value = val
                return xform.write_xform!(val)
            },
            read_callback: (val) => {
                if (!this.met(req)) return false
                memory.value = String(val)
                return true
            },
            write_callback: () => this.met(req),
        })
    }
}
