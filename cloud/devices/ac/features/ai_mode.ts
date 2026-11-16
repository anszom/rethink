// AI mode (opMode AI) on units without Auto (ACO), e.g. cooling-only RACs, whose remote calls it Auto. It
// is published as HA's auto. In it, TEMP_TARGET is the remote's comfort offset (34 + 2 * offset, -2..+2),
// not a setpoint: no target temperature is published and none is written. The offset is not exposed.
//
// The unit ignores a mode write without TEMP_TARGET and keeps a setpoint per mode, so entering AI writes
// offset 0, and leaving it writes the new mode's last seen setpoint. Found on a cooling-only RAC (#340).
import type ACDevice from '../ac_device'
import type { ClimateComponent, DeviceDiscovery } from '@/cloud/homeassistant'
import { OP_MODES } from '../enums'
import * as T from '../tags'

const { AI, AUTO } = OP_MODES
const OFFSET_ZERO = 34
// 23 °C, for a mode whose setpoint has not been seen yet
const DEFAULT_SETPOINT = 46

export function aiMode(dev: ACDevice, config: DeviceDiscovery) {
    if (!dev.caps.modes.includes(AI) || dev.caps.modes.includes(AUTO)) return

    const climate = config['components']['climate'] as ClimateComponent
    climate.modes = [...climate.modes!, 'auto']

    // the last setpoint per mode, raw
    const setpoints: Record<number, number> = {}

    const mode = dev.fields_by_id[T.OP_MODE]
    const modeRead = mode.read_xform!
    // MODES has no AI; off is handled by modeRead
    mode.read_xform = (raw) => modeRead(raw) ?? (raw === AI ? 'auto' : undefined)
    const modeWrite = mode.write_xform!
    mode.write_xform = (val) => {
        if (val === 'auto') {
            // switches the unit on, as the mode field does
            dev.raw_clip_state[T.POWER] = 1
            dev.raw_clip_state[T.TEMP_TARGET] = OFFSET_ZERO
            return AI
        }
        const code = modeWrite(val)
        if (typeof code === 'number' && dev.getModeTLV() === AI)
            dev.raw_clip_state[T.TEMP_TARGET] = setpoints[code] ?? DEFAULT_SETPOINT
        return code
    }

    // the unit reports OP_MODE before TEMP_TARGET, so the mode is current here
    const temp = dev.fields_by_id[T.TEMP_TARGET]
    const tempRead = temp.read_xform!
    temp.read_xform = (raw) => {
        const current = dev.getModeTLV()
        if (current === AI) return 'None'
        if (current !== undefined) setpoints[current] = raw
        return tempRead(raw)
    }
    const tempWrite = temp.write_xform!
    temp.write_xform = (val) => {
        const current = dev.getModeTLV()
        if (current === AI) return null
        const raw = tempWrite(val)
        if (current !== undefined && typeof raw === 'number') setpoints[current] = raw
        return raw
    }
}
