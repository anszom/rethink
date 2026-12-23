// Filter usage through the modem private command 0x02: used time, lifetime, last reset date and a
// reset button. Not caps-gated: whether the unit has it is only known from the answer to a query
// sent before the config is built, see probe().
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import * as T from '../tags'

const CMD_FILTER = 0x02

export class PrivFilter {
    usedTime: number = 0
    lifeTime: number = 0
    changedDate: number = 0
    initialQueryTimeout: ReturnType<typeof setTimeout> | undefined
    queryTimer: ReturnType<typeof setInterval> | undefined
    doReset: boolean = false
    // called once the probe is over, see probe()
    private ready?: () => void

    constructor(private readonly dev: ACDevice) {}

    /** Queries the filter data, then calls `ready` once it is in or the query timed out. */
    probe(ready: () => void) {
        if (this.dev.caps.has('mFilter', T.MFILTER_1 | T.MFILTER_200)) {
            // units with mFilter report the filter as regular TLV values
            ready()
            return
        }

        this.ready = ready
        this.dev.log('sending initial filter data query')
        this.sendQuery()

        this.initialQueryTimeout = setTimeout(() => {
            this.initialQueryTimeout = undefined

            this.dev.log('filter data query timeout, assuming no filter')
            ready()
        }, 5 * 1000)
    }

    drop() {
        if (this.initialQueryTimeout != undefined) {
            clearTimeout(this.initialQueryTimeout)
            this.initialQueryTimeout = undefined
        }

        if (this.queryTimer != undefined) {
            clearInterval(this.queryTimer)
            this.queryTimer = undefined
        }
    }

    sendQuery() {
        this.dev.sendPrivCommand(CMD_FILTER, 0x02)
    }

    sendReset() {
        if (!this.lifeTime) throw new Error('Filter lifetime not known')

        const now = new Date()
        const date = now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate()

        const buf = Buffer.alloc(4 * 3)
        // yes, it's opposite endianness vs read cmd
        buf.writeUInt32BE(this.lifeTime, 1 * 4)
        buf.writeUInt32BE(date, 2 * 4)

        this.dev.log('sending filter reset')
        this.dev.sendPrivCommand(CMD_FILTER, 0x01, buf)
    }

    /** From the device's processPrivData. */
    onPrivData(cmd: number, buf9: number, data: Buffer) {
        if (cmd !== CMD_FILTER) return

        if (data.length < 1 + 3 * 4) {
            this.dev.log('filter data too short:', data.length)
            return
        }

        this.usedTime = data.readUInt32LE(1 + 0 * 4)
        this.lifeTime = data.readUInt32LE(1 + 1 * 4)
        this.changedDate = data.readUInt32LE(1 + 2 * 4)

        // if this was the initial filter query the device config is ready now
        if (this.initialQueryTimeout != undefined) {
            this.dev.log('received initial filter data')

            clearTimeout(this.initialQueryTimeout)
            this.initialQueryTimeout = undefined

            this.ready?.()
        } else {
            // if this was not the initial query just update the HA values
            this.publish()
        }

        if (this.doReset) {
            this.doReset = false
            this.sendReset()
        }
    }

    /** From the device's processPrivDataCmdResp. */
    onPrivDataCmdResp(success: boolean, buf1: number, cmd: number, data: Buffer) {
        if (cmd !== CMD_FILTER) return

        if (!success) {
            this.dev.log('filter reset failed')
            return
        }

        this.dev.log('filter reset okay, re-querying')
        this.sendQuery()
    }

    publish() {
        // 0 until the first reset
        const changedDate = this.changedDate
            ? Math.floor(this.changedDate / 10000)
                  .toString()
                  .padStart(4, '0') +
              '-' +
              (Math.floor(this.changedDate / 100) % 100).toString().padStart(2, '0') +
              '-' +
              (this.changedDate % 100).toString().padStart(2, '0')
            : undefined

        this.dev.publishProperty('filterused', this.usedTime)
        this.dev.publishProperty('filterlife', this.lifeTime)
        this.dev.publishProperty('filterchangeddate', changedDate)
    }

    /** The entities, if the probe found a filter. */
    addEntities(config: DeviceDiscovery) {
        if (!this.lifeTime) return

        const filterUsed = {
            platform: 'sensor',
            unique_id: '$deviceid-filterused',
            state_topic: '$this/filterused',
            name: 'Filter used time',
            icon: 'mdi:air-filter',
            device_class: 'duration',
            unit_of_measurement: 'h',
            state_class: 'total_increasing',
            entity_category: 'diagnostic',
        }
        config['components']['filterused'] = filterUsed
        const filterLife = {
            platform: 'sensor',
            unique_id: '$deviceid-filterlife',
            state_topic: '$this/filterlife',
            name: 'Filter life time',
            icon: 'mdi:air-filter',
            device_class: 'duration',
            unit_of_measurement: 'h',
            entity_category: 'diagnostic',
        }
        config['components']['filterlife'] = filterLife
        const filterChanged = {
            platform: 'sensor',
            unique_id: '$deviceid-filterchangeddate',
            state_topic: '$this/filterchangeddate',
            name: 'Filter usage last reset',
            icon: 'mdi:calendar-refresh-outline',
            device_class: 'date',
            entity_category: 'diagnostic',
        }
        config['components']['changeddate'] = filterChanged

        const filterReset = {
            platform: 'button',
            unique_id: '$deviceid-filterreset',
            command_topic: '$this/filterreset/set',
            name: 'Reset filter usage',
            icon: 'mdi:calendar-refresh-outline',
            entity_category: 'diagnostic',
        }
        config['components']['filterreset'] = filterReset
        this.dev.fields_by_ha['filterreset'] = {
            name: '',
            comp: '',
            write_xform: (val) => (val === 'PRESS' ? 1 : 0),
            write_callback: (val) => {
                if (val === 1) {
                    this.doReset = true
                    // do a query first to get the most recent pre-reset values
                    this.sendQuery()
                }
                return false
            },
        }
    }

    /** After the config is published: the values, and a daily refresh. */
    start() {
        if (!this.lifeTime) return

        this.publish()

        /*
         * Refresh only once a day since a query might do an EEPROM
         * write.
         */
        this.queryTimer = setInterval(
            () => {
                this.dev.log('sending periodic filter data refresh query')
                this.sendQuery()
            },
            24 * 60 * 60 * 1000,
        )
    }
}
