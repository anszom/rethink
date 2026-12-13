import { allowExtendedType } from '@/util/casting'
import { type ComponentInfo, type Tombstone } from '../homeassistant'
import Y_V8_Y___W_B32QEUK from './Y_V8_Y___W.B32QEUK'
import { SMART_COURSES } from './washer_common'

// A complete Cotton cycle on an F2WR709S2W confirmed the inherited telemetry and core
// controls. Pause worked only while Remote Start was armed, and every resume command was
// rejected. The C9 packet observed on physical resume travels in the opposite direction,
// so neither conditional control is exposed.
const WITHHELD = [
    'start',
    'pause',
    'set_delay_end',
    'set_steam',
    'set_prewash',
    'set_turbowash',
    'set_crease_care',
    'set_steam_softener',
    'set_medic_rinse',
]

type DownloadPreset = readonly [
    course: number,
    soil: number,
    spin: number,
    temperature: number,
    rinse: number,
    options: number,
    smartCourse: number,
]

// LG-app captures on the F4WR7009SYW, plus the Small Load variant read back after a power cycle.
const DOWNLOAD_PRESETS = new Map<string, DownloadPreset>([
    ['Small Load', [0x0c, 3, 2, 2, 1, 0x01, 0x49]],
    ['Small Load (30 °C)', [0x0c, 3, 2, 3, 1, 0x01, 0x49]],
    ['Drain', [0x17, 0, 1, 0, 0, 0x00, 0x79]],
    ['Sleeve Hems and Collars', [0x01, 3, 7, 6, 1, 0x40, 0x6b]],
    ['Baby Care', [0x01, 3, 7, 6, 2, 0x50, 0x47]],
])

export default class Device extends Y_V8_Y___W_B32QEUK {
    private downloadPreset = 'Small Load'

    protected components(): Record<string, ComponentInfo | Tombstone> {
        const components = super.components()
        for (const key of WITHHELD) delete components[key]
        return allowExtendedType({
            ...components,
            stored_downloaded_course: {
                platform: 'sensor',
                unique_id: '$deviceid-stored_downloaded_course',
                state_topic: '$this/stored_downloaded_course',
                name: 'Stored downloaded program',
                device_class: 'enum',
                options: SMART_COURSES.options,
            },
            set_download_preset: {
                platform: 'select',
                unique_id: '$deviceid-set_download_preset',
                state_topic: '$this/set_download_preset',
                command_topic: '$this/set_download_preset/set',
                name: 'Preset to download',
                options: [...DOWNLOAD_PRESETS.keys()],
            },
            download_preset: {
                platform: 'button',
                unique_id: '$deviceid-download_preset',
                command_topic: '$this/download_preset/set',
                payload_press: '',
                name: 'Download preset',
                icon: 'mdi:download',
            },
        })
    }

    processState(s: Buffer) {
        super.processState(s)
        this.publishProperty('stored_downloaded_course', SMART_COURSES.map(s[25]))
        this.publishProperty('set_download_preset', this.downloadPreset)
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'set_download_preset') {
            if (DOWNLOAD_PRESETS.has(mqttValue)) {
                this.downloadPreset = mqttValue
                this.publishProperty(prop, mqttValue)
            }
            return
        }

        if (prop === 'download_preset') {
            const preset = DOWNLOAD_PRESETS.get(this.downloadPreset)
            if (!preset) return
            const [course, soil, spin, temperature, rinse, options, smartCourse] = preset
            // The download command writes the slot without starting a wash.
            this.send(
                Buffer.from([
                    0xf0,
                    0x25,
                    0x03,
                    0x15, // length field from LG's WMDownload schema
                    course,
                    soil,
                    spin,
                    temperature,
                    rinse,
                    0,
                    0,
                    0,
                    0,
                    options,
                    0,
                    0,
                    smartCourse,
                    0,
                    0,
                    0,
                ]),
            )
            return
        }

        super.setProperty(prop, mqttValue)
    }
}
