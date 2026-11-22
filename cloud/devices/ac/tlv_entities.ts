// HA entity builders for the TLV air conditioners: each adds a component and the field behind it.
import type TLVDevice from '../tlv_device'
import type { FieldDefinition } from '../tlv_device'
import type { ComponentInfo, DeviceDiscovery } from '../../homeassistant'
import { allowExtendedType } from '@/util/casting'
import type { Enum } from '@/util/enum'

/** A countdown in hours, set and reported by the unit in minutes. */
export function addTimerField(
    dev: TLVDevice,
    config: DeviceDiscovery,
    id: number,
    name: string,
    desc: string,
    icon: string,
    max: number,
) {
    const comp = {
        platform: 'number',
        unique_id: '$deviceid-' + name,
        name: desc,
        icon: icon,
        device_class: 'duration',
        unit_of_measurement: 'h',
        min: 0,
        max: max,
        step: 0.25,
        mode: 'slider',
    } as const
    config['components'][name] = comp

    /*
     * Upon setting this field the device starts counting down and
     * every minute sends the remaining time.
     */
    dev.addField(config, {
        id: id,
        name: '',
        comp: name,
        read_xform: (raw) => Math.ceil(raw / 60 / 0.25) * 0.25,
        write_xform: (val) => Math.round(Number(val) * 60),
    })
}

/**
 * A diagnostic sensor, created only if the unit has reported one of `ids` (the first one with a
 * value `read_xform` accepts is used).
 */
export function addOptionalSensorField(
    dev: TLVDevice,
    config: DeviceDiscovery,
    ids: number | number[],
    name: string,
    desc: string,
    icon?: string,
    extra?: Record<string, unknown>,
    read_xform?: FieldDefinition['read_xform'],
) {
    if (typeof ids === 'number') {
        ids = [ids]
    }

    let id = ids.find(
        (val) => dev.raw_clip_state[val] != null && (read_xform == null || read_xform(dev.raw_clip_state[val]) != null),
    )
    if (id == null) return

    const comp = {
        icon: icon ?? undefined,
        platform: 'sensor',
        unique_id: '$deviceid-' + name,
        name: desc,
        entity_category: 'diagnostic',
        ...extra,
    }

    config['components'][name] = comp

    dev.addField(config, {
        id: id,
        name: '',
        comp: name,
        writable: false,
        read_xform: read_xform,
    })
}

export function addOptionalSensorTempField(
    dev: TLVDevice,
    config: DeviceDiscovery,
    ids: number | number[],
    name: string,
    desc: string,
    icon?: string,
    read_xform?: FieldDefinition['read_xform'],
) {
    addOptionalSensorField(
        dev,
        config,
        ids,
        name,
        desc,
        icon,
        {
            device_class: 'temperature',
            unit_of_measurement: '°C',
            state_class: 'measurement',
            suggested_display_precision: 2,
        },
        read_xform,
    )
}

export function addConfigSwitchField(
    dev: TLVDevice,
    config: DeviceDiscovery,
    id: number,
    name: string,
    desc: string,
    icon: string,
    onValue = 1,
    offValue = 0,
) {
    const comp = {
        platform: 'switch',
        unique_id: '$deviceid-' + name,
        name: desc,
        icon: icon,
        entity_category: 'config',
    }
    config['components'][name] = comp

    dev.addField(config, {
        id: id,
        name: '',
        comp: name,
        write_xform: (val) => (val === 'ON' ? onValue : offValue),
        read_xform: (raw) => (raw === offValue ? 'OFF' : 'ON'),
    })
}

export function addSelectField(
    dev: TLVDevice,
    config: DeviceDiscovery,
    id: number,
    name: string,
    desc: string,
    icon: string,
    options: string[],
    values: Enum<string>,
) {
    config['components'][name] = allowExtendedType<ComponentInfo, ComponentInfo & Record<string, unknown>>({
        platform: 'select',
        unique_id: '$deviceid-' + name,
        name: desc,
        icon: icon,
        entity_category: 'config',
        options: options,
    })

    dev.addField(config, {
        id: id,
        name: '',
        comp: name,
        read_xform: (raw) => values.map(raw),
        write_xform: (val) => values.unmap(val),
    })
}

/** Lowest/highest setpoint over the per-mode limits a unit reports (half-degrees), if any. */
export function tempLimit(dev: TLVDevice, pick: (...values: number[]) => number, tags: number[]) {
    const limits = tags.map((t) => dev.raw_clip_state[t]).filter((v) => v)
    return limits.length ? pick(...limits) / 2 : undefined
}
