import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import T1789EFH_F, {
    FLAGS_OFFSET,
    PHASE_OFF,
    PHASE_OFFSET,
    REMOTE_START_OFFSET,
    REMOTE_START_ON,
    RESERVE_HOUR_OFFSET,
    RESERVE_MIN_OFFSET,
    RINSE_OFFSET,
    SMART_COURSE_ACTIVE_OFFSET,
} from './T1789EFH_F'

// LG WT7400CV top-load washer, matched on modelId "TLTU7CBP" (thinq2 deviceType 201).
//
// The status record, course codes and start/pause/power-off commands are T1789EFH_F's. The differences:
//   * status arrives in the long 0xFF framing, as 29-byte records inside a 0xEC envelope; the record has
//     T1789EFH_F's layout with two more bytes at the end
//   * Cold Wash is selectable
//   * the appliance accepts the start packet with Remote Start off, which the LG app does not allow, so
//     start and resume are only sent while it is armed
//   * the initial time estimate is encoded differently, see initialTime
//   * the start/resume packet carries the active smart course, the soak setting and the delay
//   * the record holds twice the rinse count the start packet takes
//
// The smart course codes other than Small Load are inherited and not verified on this model.

const CLASS_BYTE = 0x20
const RECORD_LEN = 29

// Selecting Cold Wash clears the Turbo Wash bit, and pressing Turbo Wash clears this one
const FLAG_COLD_WASH = 0x20
const PRE_STATE_OFFSET = 20
const PHASE_DELAYED = 0x09
const SOAK_OFFSET = 25
const CMD_RINSE_OFFSET = 6
const CMD_SOAK_OFFSET = 10
const CMD_DELAY_HOUR_OFFSET = 11
const CMD_DELAY_MIN_OFFSET = 12
const CMD_SMART_COURSE_OFFSET = 13
// Sent in place of the delay to resume a paused Delay Wash
const CMD_DELAY_UNCHANGED = 0xff

export default class Device extends T1789EFH_F {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta)
        const config = this.config!
        Object.assign(
            config.components,
            allowExtendedType({
                cold_wash: {
                    platform: 'binary_sensor',
                    unique_id: '$deviceid-cold_wash',
                    state_topic: '$this/cold_wash',
                    name: 'Cold Wash',
                    icon: 'mdi:snowflake',
                },
            }),
        )
        this.setConfig(config)
    }

    // The appliance sends the estimate as n = h*256+m re-split into [n/60][n%60] (1:22 → 278 → 04 26); the
    // parent's h*60+m recovers n.
    protected initialTime(rec: Buffer) {
        const raw = super.initialTime(rec)
        return (raw >> 8) * 60 + (raw & 0xff)
    }

    protected startCommand(rec: Buffer, resuming: boolean) {
        const cmd = super.startCommand(rec, resuming)
        const keepDelay = resuming && rec[PRE_STATE_OFFSET] === PHASE_DELAYED
        // Resume takes the record's value as is and leaves the selection alone. A start given that value
        // doubles the selected rinses, which the LG app does
        if (!resuming) cmd[CMD_RINSE_OFFSET] = rec[RINSE_OFFSET] >> 1
        cmd[CMD_SOAK_OFFSET] = rec[SOAK_OFFSET]
        cmd[CMD_DELAY_HOUR_OFFSET] = keepDelay ? CMD_DELAY_UNCHANGED : rec[RESERVE_HOUR_OFFSET]
        cmd[CMD_DELAY_MIN_OFFSET] = keepDelay ? CMD_DELAY_UNCHANGED : rec[RESERVE_MIN_OFFSET]
        cmd[CMD_SMART_COURSE_OFFSET] = rec[SMART_COURSE_ACTIVE_OFFSET]
        return cmd
    }

    setProperty(prop: string, value: string) {
        const rec = this.lastRecord
        if (prop === 'start' && !(rec && rec[REMOTE_START_OFFSET] & REMOTE_START_ON)) return
        super.setProperty(prop, value)
    }

    protected processRecord(buf: Buffer) {
        super.processRecord(buf)
        const rec = this.lastRecord!
        const coldWash = rec[PHASE_OFFSET] !== PHASE_OFF && (rec[FLAGS_OFFSET] & FLAG_COLD_WASH) !== 0
        this.publishProperty('cold_wash', coldWash ? 'ON' : 'OFF')
    }

    processAABB(buf: Buffer) {
        this.processEnvelopedStatus(buf, CLASS_BYTE, RECORD_LEN, this.processRecord)
    }
}
