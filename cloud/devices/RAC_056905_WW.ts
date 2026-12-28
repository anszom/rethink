import ACDevice from './ac/ac_device'
import { Device as Thinq2Device } from '../thinq2/device'
import { DeviceDiscovery, type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import * as T from './ac/tags'
import { displayLight } from './ac/features/display'
import { PrivFilter } from './ac/features/filter_priv'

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
    [0x4de6, 1], // firmware 0x690454: 0=off, 1=on
    [0x4eb9, 0], // H09S1D, firmware 0x55703: 0=on, 1=off (as the ThinQ app shows it)
    [0x5449, 0], // US-Q19MWZE, firmware 0x885631: 0=on, 1=off
    [0x4aba, 0], // firmware 0x885612: 0=on, 1=off
    [0x4d06, 0], // firmware 0x885612: 0=on, 1=off
    [0x4a76, 0], // firmware 0x885612: 0=on, 1=off
    [0x4fe8, 0], // VM182C9.NKP11, firmware 0x885605: 0=on, 1=off
])

// Negative cases: these versions don't support writing the light value
// 0x4dda / 0x690409
// 0x4d81 / 0x690409
// 0x4dfa / 0x690457
// 0x4d87 / 0x690409 (DC12RT)

export default class Device extends ACDevice {
    filter = new PrivFilter(this)
    private autoDryRefresh?: ReturnType<typeof setTimeout>

    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, meta, { tempStep: 0.5 })
    }

    drop() {
        clearTimeout(this.autoDryRefresh)
        this.filter.drop()
        super.drop()
    }

    processPrivData(cmd: number, buf9: number, data: Buffer) {
        this.filter.onPrivData(cmd, buf9, data)
    }

    processPrivDataCmdResp(success: boolean, buf1: number, cmd: number, data: Buffer) {
        this.filter.onPrivDataCmdResp(success, buf1, cmd, data)
    }

    initialValuesReady() {
        // the filter entities depend on the answer
        this.filter.probe(() => this.makeConfig())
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

        // Both S3-M18KL1MA and S3-M12JA2PA advertise AUTODRY and report 0/1.
        // Only the former accepted writes in both directions (0x4d87/0x690409 ignored them).
        if (
            caps.eepromChecksum === 0x4ab3 &&
            this.raw_clip_state[T.CAPS_FIRMWARE_VERSION] === 0x690457 &&
            config.components.autodry?.platform === 'binary_sensor' &&
            !config.components.autodrysetting &&
            [0, 1].includes(this.raw_clip_state[T.AUTODRY])
        ) {
            // Keep the existing diagnostic entity and use its reports as switch feedback.
            const setting = {
                platform: 'switch',
                unique_id: '$deviceid-autodrysetting',
                name: 'Auto dry setting',
                icon: 'mdi:hair-dryer',
                entity_category: 'config',
                state_topic: '$this/autodry-',
            }
            config.components.autodrysetting = setting
            this.addField(config, {
                comp: 'autodrysetting',
                name: '',
                readable: false,
                write_xform: (val) => (val === 'ON' ? 1 : val === 'OFF' ? 0 : undefined),
                write_callback: (v) => {
                    // A write does not reliably trigger a notification. Read the setting back
                    // without changing the cached state before the reply.
                    this.send([1, 1, 2, 1, 1], [{ t: T.AUTODRY, v }])
                    clearTimeout(this.autoDryRefresh)
                    this.autoDryRefresh = setTimeout(() => this.query(), 3000)
                    return false
                },
            })
        }

        this.filter.addEntities(config)
    }

    makeConfig() {
        super.makeConfig()
        this.filter.start()
    }
}
