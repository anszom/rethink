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

export type GatedFieldOptions = {
    /**
     * Whether HA greys the entity out while the requirement is not met (default true). Without it, a
     * value set meanwhile is only remembered, for a setting the user may change any time.
     */
    gateAvailability?: boolean
    /**
     * With `remember`: re-send only when the state goes from one the requirement refuses to one it
     * allows (off -> on, say), not on every change between allowed states. For settings whose
     * re-sending is not known to be silent.
     */
    resendOnEdges?: boolean
    /**
     * With `remember`, stage only explicit requests made while unavailable. Consume each pending
     * request on the next allowed write. Device reports must never create pending commands.
     */
    stageOnce?: boolean
}

/**
 * Gates entities on one piece of device state (e.g. an AC's mode, with off as one of the values).
 * Gated entities get an availability topic, so HA greys them out while their requirement is not
 * met. The device calls update() once per report, after all of its values are processed.
 */
export class StateGate<T> {
    private prev: { state: T } | undefined
    private readonly gated: Record<string, Requirement<T>> = {}
    // settings to re-send when the state changes, see addField
    private readonly remembered: {
        name: string
        req: Requirement<T>
        onEdges: boolean
        value?: string
        reported?: string | number
    }[] = []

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
        const prev = this.prev
        // An explicitly staged field may arrive before or after power in the same report.
        // Match requests only against a fresh value from an allowed state.
        for (const field of this.remembered) {
            const reported = field.reported
            if (reported === undefined) continue
            field.reported = undefined
            if (!field.req.allows(state)) continue
            if (field.value === String(reported)) field.value = undefined
            this.dev.publishProperty(field.name + '-', reported)
        }
        if (prev && prev.state === state) return
        this.prev = { state }

        for (const { name, req, value, onEdges } of this.remembered) {
            if (value === undefined || !req.allows(state)) continue
            if (onEdges && prev && req.allows(prev.state)) continue
            this.dev.setProperty(name + '-', value)
        }
        this.publishAvailability()
    }

    /**
     * A setting that the unit only accepts while the requirement is met, gated as with gate(). Reads
     * outside that state are ignored. With `remember`, the last requested value is re-sent whenever
     * the state changes to one that accepts it (like airclean/energysave). A callback for `remember`
     * selects the values to remember: reading or writing any other value forgets the setting, so
     * nothing is re-sent until a remembered value is seen again. For modes the unit ends by itself,
     * or that are not known to survive a re-send.
     */
    addField(
        config: DeviceDiscovery,
        id: number,
        name: string,
        component: Record<string, unknown>,
        xform: Pick<FieldDefinition, 'read_xform' | 'write_xform'>,
        remember: boolean | ((value: string) => boolean),
        req: Requirement<T>,
        opts: GatedFieldOptions = {},
    ) {
        const memory = {
            name,
            req,
            onEdges: !!opts.resendOnEdges,
            value: undefined as string | undefined,
            reported: undefined as string | number | undefined,
        }
        if (remember || opts.stageOnce) this.remembered.push(memory)
        const keep = (val: string) => (typeof remember !== 'function' || remember(val) ? val : undefined)

        config['components'][name] = allowExtendedType<ComponentInfo, ComponentInfo & Record<string, unknown>>({
            platform: 'switch',
            unique_id: '$deviceid-' + name,
            entity_category: 'config',
            ...component,
            ...(remember ? { optimistic: true } : {}),
        })
        if (opts.gateAvailability ?? true) this.gate(config, name, req)

        this.dev.addField(config, {
            id: id,
            name: '',
            comp: name,
            read_xform: xform.read_xform,
            write_xform: (val) => {
                memory.value = opts.stageOnce && this.met(req) ? undefined : keep(val)
                return xform.write_xform!(val)
            },
            read_callback: (val) => {
                if (opts.stageOnce) {
                    memory.reported = val
                    return false
                }
                if (!this.met(req)) return false
                memory.value = keep(String(val))
                return true
            },
            write_callback: () => this.met(req),
        })
    }
}
