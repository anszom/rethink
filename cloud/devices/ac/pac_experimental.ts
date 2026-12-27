import type ACDevice from './ac_device'
import type { ClimateComponent, DeviceDiscovery } from '@/cloud/homeassistant'
import { Enum } from '@/util/enum'
import * as T from './tags'

// Reference encodings from anszom/rethink#122. The matching ThinQ model ID alone does not prove
// that another retail model uses them, so the driver enables this module only for an opted-in ID.
const ON_OFF = Enum.of({ OFF: 0, ON: 1 })
const CONTROLS = [
    { tag: 0x2a2, id: 'uvnano', name: 'UVnano', values: ON_OFF },
    { tag: 0x29d, id: 'quiet', name: 'Quiet mode', values: ON_OFF },
    { tag: 0x3a9, id: 'childlock', name: 'Child lock', values: ON_OFF },
    { tag: 0x1be, id: 'spacefit', name: 'Space-fit wind', values: ON_OFF },
    { tag: 0x2a8, id: 'onesidewind', name: 'One-side wind', options: Enum.of({ off: 0, left: 1, right: 2 }) },
    {
        tag: 0x337,
        id: 'humiditydisplay',
        name: 'Humidity display',
        options: Enum.of({ 'while running': 0, always: 1 }),
    },
    {
        tag: 0x1f2,
        id: 'autodrylevel',
        name: 'Auto dry level',
        options: Enum.of({ '1': 2, '2': 3, '3': 4, '4': 5, '5': 6 }),
    },
    { tag: 0x1fb, id: 'tempstep', name: 'Temperature step', options: Enum.of({ '0.5': 0, '1': 1 }) },
    {
        tag: 0x3a2,
        id: 'hxclean',
        name: 'Cleaning - Heat exchanger',
        values: new Enum([
            ['OFF', [0, 255]],
            ['ON', 1],
        ]),
    },
    { tag: 0x165, id: 'allclean', name: 'Cleaning - ALL', values: Enum.of({ OFF: 0, ON: 2 }), onCommand: 100 },
] as const

const TEMP_STEP = 0x1fb
const TEMP_STEP_COMPANION = 0x1fc
const WRITE_HEADER = [1, 1, 2, 1, 1]

/** Register features only after this connection has reported a value understood by the reference. */
export function addExperimentalPACControls(dev: ACDevice, config: DeviceDiscovery) {
    const addedTags: number[] = []
    for (const control of CONTROLS) {
        const { tag, id, name } = control
        const options = 'options' in control ? control.options : undefined
        const values = 'values' in control ? control.values : options!
        const raw = dev.raw_clip_state[tag]
        if (config.components[id] || dev.fields_by_id[tag] || raw == null || values.map(raw) == null) continue

        const entity = {
            platform: options ? 'select' : 'switch',
            unique_id: '$deviceid-' + id,
            name,
            entity_category: 'config',
            enabled_by_default: true,
            ...(options ? { options: options.options } : {}),
        }
        config.components[id] = entity
        dev.addField(config, {
            id: tag,
            name: '',
            comp: id,
            read_xform: (value) => values.map(value),
            write_xform: (value) => {
                if (values.map(dev.raw_clip_state[tag]) == null) return null
                if (value === 'ON' && 'onCommand' in control) return control.onCommand
                return values.unmap(value) ?? null
            },
            write_callback: (value) => {
                const fields: { t: number; v: number }[] = [{ t: tag, v: value }]
                if (tag === TEMP_STEP) fields.push({ t: TEMP_STEP_COMPANION, v: 0 })
                dev.send(WRITE_HEADER, fields)
                return false // MQTT state follows the appliance reply, not the command.
            },
        })
        addedTags.push(tag)
    }

    let added = addedTags.length > 0
    if (!config.components.autodrycancel && dev.fields_by_id[T.AUTODRY_REMAIN]) {
        const button = {
            platform: 'button',
            unique_id: '$deviceid-autodrycancel',
            name: 'Cancel auto dry',
            command_topic: '$this/autodrycancel/set',
            entity_category: 'diagnostic',
            enabled_by_default: true,
        }
        config.components.autodrycancel = button
        dev.fields_by_ha.autodrycancel = {
            name: '',
            comp: 'autodrycancel',
            write_xform: (value) => (value === 'PRESS' && dev.raw_clip_state[T.AUTODRY_REMAIN] > 0 ? 0 : null),
            write_callback: () => {
                dev.send(WRITE_HEADER, [{ t: T.AUTODRY_REMAIN, v: 0 }])
                return false
            },
        }
        added = true
    }

    if (config.components.tempstep) {
        const raw = dev.raw_clip_state[TEMP_STEP]
        const climate = config.components.climate as ClimateComponent
        if ((raw === 0 || raw === 1) && climate) {
            const step = raw === 0 ? 0.5 : 1
            if (climate.temp_step !== step) {
                Object.assign(climate, { temp_step: step, precision: step })
                added = true
            }
        }
    }
    return { added, addedTags }
}
