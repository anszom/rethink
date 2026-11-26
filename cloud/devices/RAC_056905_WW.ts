import ACDevice from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import * as T from './ac/tags'
import { displayLight } from './ac/features/display'

// DISPLAY_LIGHT (0x21f) is not shown in the official ThinQ app and is present on multiple RAC
// variants, but its polarity and writability differ between indoor units. Only
// expose it for hardware revisions verified to both report and accept the value
// with this polarity.
//
// Contributors: feel free to make single-line PR's to extend this list. The whole
// unit testing ceremony would be overkill here.
//
// EEPROM checksum -> the value that means "display on"
const DISPLAY_LIGHT_EEPROM_CHECKSUMS = new Map([
    [0x4e88, 1], // S4NW12JA31A, firmware 0x690441: 0=off, 1=on
    [0x551d, 1], // AP09RK, firmware 0x690474: 0=off, 1=on
    [0x4c19, 1], // S3NM07AA1MA, firmware  0x690457: 0=off, 1=on
    [0x4f58, 1], // S4NW24K231E, firmware 0x516701: 0=off, 1=on
    [0x4e95, 1], // firmware 0x690464: 0=off, 1=on
    [0x4eb9, 0], // H09S1D, firmware 0x55703: 0=on, 1=off (as the ThinQ app shows it)
    [0x5449, 0], // US-Q19MWZE, firmware 0x885631: 0=on, 1=off
    [0x4aba, 0], // firmware 0x885612: 0=on, 1=off
    [0x4d06, 0], // firmware 0x885612: 0=on, 1=off
    [0x4fe8, 0], // VM182C9.NKP11, firmware 0x885605: 0=on, 1=off
])

// Negative cases: these versions don't support writing the light value
// 0x4dda / 0x690409
// 0x4d81 / 0x690409
// 0x4dfa / 0x690457
// 0x4d87 / 0x690409 (DC12RT)

export default class Device extends ACDevice {
    filterUsedTime: number = 0
    filterLifeTime: number = 0
    filterChangedDate: number = 0
    filterInitialQueryTimeout: ReturnType<typeof setTimeout> | undefined
    filterQueryTimer: ReturnType<typeof setInterval> | undefined
    filterDoReset: boolean = false

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { tempStep: 0.5 })
    }

    drop() {
        if (this.filterInitialQueryTimeout != undefined) {
            clearTimeout(this.filterInitialQueryTimeout)
            this.filterInitialQueryTimeout = undefined
        }

        if (this.filterQueryTimer != undefined) {
            clearInterval(this.filterQueryTimer)
            this.filterQueryTimer = undefined
        }

        super.drop()
    }

    processPrivData(cmd: number, buf9: number, data: Buffer) {
        if (cmd == 0x02) this.processFilterData(buf9, data)
    }

    processPrivDataCmdResp(success: boolean, buf1: number, cmd: number, data: Buffer) {
        if (cmd == 0x2) this.processFilterCmdResp(success, data)
    }

    sendFilterQuery() {
        this.sendPrivCommand(0x02, 0x02)
    }

    sendFilterReset() {
        if (!this.filterLifeTime) throw new Error('Filter lifetime not known')

        const now = new Date()
        const date = now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate()

        const buf = Buffer.alloc(4 * 3)
        // yes, it's opposite endianness vs read cmd
        buf.writeUInt32BE(this.filterLifeTime, 1 * 4)
        buf.writeUInt32BE(date, 2 * 4)

        this.log('sending filter reset')
        this.sendPrivCommand(0x02, 0x01, buf)
    }

    initialValuesReady() {
        if (!this.caps.has('mFilter', T.MFILTER_1 | T.MFILTER_200)) {
            // no mFilter, check basic filter management support
            this.initProbeForFilter()
        } else {
            // unsupported mFilter management support
            this.makeConfig()
        }
    }

    initProbeForFilter() {
        this.log('sending initial filter data query')
        this.sendFilterQuery()

        this.filterInitialQueryTimeout = setTimeout(() => {
            this.filterInitialQueryTimeout = undefined

            this.log('filter data query timeout, assuming no filter')
            this.makeConfig()
        }, 5 * 1000)
    }

    processFilterData(buf9: number, data: Buffer) {
        if (data.length < 1 + 3 * 4) {
            this.log('filter data too short:', data.length)
            return
        }

        this.filterUsedTime = data.readUInt32LE(1 + 0 * 4)
        this.filterLifeTime = data.readUInt32LE(1 + 1 * 4)
        this.filterChangedDate = data.readUInt32LE(1 + 2 * 4)

        // if this was the initial filter query the device config is ready now
        if (this.filterInitialQueryTimeout != undefined) {
            this.log('received initial filter data')

            clearTimeout(this.filterInitialQueryTimeout)
            this.filterInitialQueryTimeout = undefined

            this.makeConfig()
        } else {
            // if this was not the initial query just update the HA values
            this.publishFilterData()
        }

        if (this.filterDoReset) {
            this.filterDoReset = false
            this.sendFilterReset()
        }
    }

    publishFilterData() {
        const changedDate =
            Math.floor(this.filterChangedDate / 10000)
                .toString()
                .padStart(4, '0') +
            '-' +
            (Math.floor(this.filterChangedDate / 100) % 100).toString().padStart(2, '0') +
            '-' +
            (this.filterChangedDate % 100).toString().padStart(2, '0')

        this.publishProperty('filterused', this.filterUsedTime)
        this.publishProperty('filterlife', this.filterLifeTime)
        this.publishProperty('filterchangeddate', changedDate)
    }

    processFilterCmdResp(success: boolean, data: Buffer) {
        if (!success) {
            this.log('filter reset failed')
            return
        }

        this.log('filter reset okay, re-querying')
        this.sendFilterQuery()
    }

    addFeatures(config: DeviceDiscovery) {
        super.addFeatures(config)
        const caps = this.caps

        // RAC_88_DISPLAY_CONTROL is the only display bit of the H09S1DA, which also uses the inverted
        // polarity (0 = on). If other units with it turn out to behave the same, they may not need the allowlist.
        const on = DISPLAY_LIGHT_EEPROM_CHECKSUMS.get(caps.eepromChecksum!)
        if (caps.has('display', T.DISPLAY_BRIGHTNESS_CONTROL | T.DISPLAY_RAC_88_CONTROL) && on !== undefined) {
            displayLight(this, config, on, 1 - on)
        }

        if (this.filterLifeTime) {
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
            this.fields_by_ha['filterreset'] = {
                name: '',
                comp: '',
                write_xform: (val) => (val === 'PRESS' ? 1 : 0),
                write_callback: (val) => {
                    if (val === 1) {
                        this.filterDoReset = true
                        // do a query first to get the most recent pre-reset values
                        this.sendFilterQuery()
                    }
                    return false
                },
            }
        }
    }

    makeConfig() {
        super.makeConfig()

        if (this.filterLifeTime) {
            this.publishFilterData()

            /*
             * Refresh only once a day since a query might do an EEPROM
             * write.
             */
            this.filterQueryTimer = setInterval(
                () => {
                    this.log('sending periodic filter data refresh query')
                    this.sendFilterQuery()
                },
                24 * 60 * 60 * 1000,
            )
        }
    }
}
