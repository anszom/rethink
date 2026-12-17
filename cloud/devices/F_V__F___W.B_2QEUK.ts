import { type ComponentInfo, type Tombstone } from '../homeassistant'
import { allowExtendedType } from '@/util/casting'
import { Enum } from '@/util/enum'
import { DRYING_MODES } from './washer_common'
import Base from './Y_V8_Y___W.B32QEUK'

const STATUS_LENGTH = 32

// Dial courses confirmed against F2DV9S8H2E packets and modelJson, plus base courses used by
// SmartCourses in the download slot.
export const COURSES = Enum.of({
    'Not selected': 0x00,
    Cotton: 0x01,
    'Easy Care': 0x02,
    'Eco 40-60': 0x04,
    Duvet: 0x05,
    Mix: 0x07,
    'Sports Wear': 0x08,
    'Speed 14': 0x0c,
    'Steam Refresh': 0x0d,
    'Rinse + Spin': 0x0e,
    'Tub Clean': 0x12,
    'Wash+Dry': 0x13,
    'Spin only': 0x17,
    'Dry Only': 0x18,
    Wool: 0x1b,
    Delicate: 0x20,
    'Allergy Care': 0x2d,
    'Quick Tub Clean': 0x30,
    'TurboWash 39': 0x31,
})

type DownloadCourseSpec = {
    code: number
    course: number
    soil: number
    spin: number
    temp: number
    rinse: number
    dry: number
    options: number
    flags: number
}

// All 32 SmartCourses from F2DV9S8H2E modelJson; wire format (F0 25 03 15 ...) verified against
// captured LG Cloud downloads for School Uniform (0x35) and Rinse + Spin (0x64).
export const DOWNLOAD_COURSES: Record<string, DownloadCourseSpec> = {
    'Baby Care': {
        code: 0x47,
        course: 0x01,
        soil: 3,
        spin: 0x07,
        temp: 6,
        rinse: 2,
        dry: 0,
        options: 0x50,
        flags: 0x02,
    },
    Hygiene: { code: 0x48, course: 0x2d, soil: 3, spin: 0xff, temp: 6, rinse: 1, dry: 0, options: 0x80, flags: 0x02 },
    'Small Load': {
        code: 0x49,
        course: 0x0c,
        soil: 3,
        spin: 0x02,
        temp: 2,
        rinse: 1,
        dry: 0,
        options: 0x01,
        flags: 0x02,
    },
    Lingerie: { code: 0x4a, course: 0x20, soil: 3, spin: 0x05, temp: 2, rinse: 1, dry: 0, options: 0x00, flags: 0x02 },
    'Cold Wash': {
        code: 0x4d,
        course: 0x01,
        soil: 3,
        spin: 0xff,
        temp: 1,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    'Rinse + Spin': {
        code: 0x64,
        course: 0x0e,
        soil: 3,
        spin: 0xff,
        temp: 0,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    'Kids Wear': {
        code: 0x34,
        course: 0x01,
        soil: 3,
        spin: 0x09,
        temp: 6,
        rinse: 1,
        dry: 0,
        options: 0x40,
        flags: 0x02,
    },
    'School Uniform': {
        code: 0x35,
        course: 0x02,
        soil: 3,
        spin: 0x07,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x22,
    },
    'Swimming Wear': {
        code: 0x36,
        course: 0x1b,
        soil: 3,
        spin: 0x02,
        temp: 2,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    'Rainy Season': {
        code: 0x37,
        course: 0x01,
        soil: 3,
        spin: 0xff,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    Jeans: { code: 0x39, course: 0x20, soil: 3, spin: 0xff, temp: 2, rinse: 1, dry: 0, options: 0x00, flags: 0x02 },
    'Sweat Stain': {
        code: 0x3b,
        course: 0x01,
        soil: 3,
        spin: 0xff,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    Deodorization: {
        code: 0x3c,
        course: 0x0d,
        soil: 0,
        spin: 0x00,
        temp: 0,
        rinse: 0,
        dry: 0,
        options: 0x80,
        flags: 0x02,
    },
    'Single Garment': {
        code: 0x3e,
        course: 0x0c,
        soil: 3,
        spin: 0x02,
        temp: 2,
        rinse: 1,
        dry: 0,
        options: 0x01,
        flags: 0x02,
    },
    'Colour Protection': {
        code: 0x3f,
        course: 0x20,
        soil: 3,
        spin: 0x05,
        temp: 2,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    'Minimize Wrinkles': {
        code: 0x6f,
        course: 0x01,
        soil: 3,
        spin: 0xff,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x22,
    },
    'Lightly Soiled Items': {
        code: 0x65,
        course: 0x1b,
        soil: 3,
        spin: 0x02,
        temp: 2,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    'Minimize Detergent Residue': {
        code: 0x66,
        course: 0x01,
        soil: 3,
        spin: 0xff,
        temp: 4,
        rinse: 2,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    '1hr. Wash': {
        code: 0x67,
        course: 0x01,
        soil: 3,
        spin: 0xff,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x01,
        flags: 0x02,
    },
    Refresh: { code: 0x6a, course: 0x0d, soil: 0, spin: 0x00, temp: 0, rinse: 0, dry: 0, options: 0x80, flags: 0x02 },
    'Sleeve Hems and Collars': {
        code: 0x6b,
        course: 0x01,
        soil: 3,
        spin: 0x07,
        temp: 6,
        rinse: 1,
        dry: 0,
        options: 0x40,
        flags: 0x02,
    },
    'Juice and Food Stains': {
        code: 0x6c,
        course: 0x01,
        soil: 3,
        spin: 0x07,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x40,
        flags: 0x02,
    },
    'Quick Tub Clean': {
        code: 0x71,
        course: 0x30,
        soil: 3,
        spin: 0x02,
        temp: 1,
        rinse: 0,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
    Drain: { code: 0x79, course: 0x17, soil: 0, spin: 0x01, temp: 0, rinse: 0, dry: 0, options: 0x00, flags: 0x02 },
    Spin: { code: 0x7a, course: 0x17, soil: 0, spin: 0xff, temp: 0, rinse: 0, dry: 0, options: 0x00, flags: 0x02 },
    'Dry 30': { code: 0x43, course: 0x18, soil: 0, spin: 0x00, temp: 0, rinse: 0, dry: 3, options: 0x00, flags: 0x02 },
    'Dry 60': { code: 0x44, course: 0x18, soil: 0, spin: 0x00, temp: 0, rinse: 0, dry: 4, options: 0x00, flags: 0x02 },
    'Turbo Dry': {
        code: 0x45,
        course: 0x18,
        soil: 0,
        spin: 0x00,
        temp: 0,
        rinse: 0,
        dry: 2,
        options: 0x00,
        flags: 0x02,
    },
    'Shirt Dry': {
        code: 0x46,
        course: 0x18,
        soil: 0,
        spin: 0x00,
        temp: 0,
        rinse: 0,
        dry: 10,
        options: 0x00,
        flags: 0x02,
    },
    'Quick Wash + Dry': {
        code: 0x42,
        course: 0x01,
        soil: 3,
        spin: 0x07,
        temp: 1,
        rinse: 1,
        dry: 3,
        options: 0x00,
        flags: 0x02,
    },
    Duvet: { code: 0x81, course: 0x05, soil: 3, spin: 0x07, temp: 1, rinse: 1, dry: 0, options: 0x00, flags: 0x02 },
    Sportswear: {
        code: 0x82,
        course: 0x08,
        soil: 3,
        spin: 0x05,
        temp: 4,
        rinse: 1,
        dry: 0,
        options: 0x00,
        flags: 0x02,
    },
}

const DOWNLOAD_COURSE_ENUM = new Enum<string>(Object.entries(DOWNLOAD_COURSES).map(([name, spec]) => [name, spec.code]))

// LG F2DV9S8H2E washer/dryer combo: same byte layout (bytes 0..31) and commands as
// Y_V8_Y___W.B32QEUK, but sends bare 32-byte 0xEB/0xEC status records (00 1F marker) rather than
// enveloped 39-byte records, adds a drum heater (dryLevel at s[13]), and supports F0 25 SmartCourse
// downloads.
export default class Device extends Base {
    private reportedDryingMode = 0
    private reportedSmartCourse = 0
    private reportedWrinkleCare = false
    private pendingDryingMode: number | undefined
    private pendingWrinkleCare: boolean | undefined

    protected courses() {
        return COURSES
    }

    protected components(): Record<string, ComponentInfo | Tombstone> {
        return allowExtendedType({
            ...super.components(),
            smart_course: {
                platform: 'sensor',
                unique_id: '$deviceid-smart_course',
                state_topic: '$this/smart_course',
                name: 'Downloaded course',
                icon: 'mdi:cloud-download-outline',
                device_class: 'enum',
                options: DOWNLOAD_COURSE_ENUM.options,
            },
            drying_mode: {
                platform: 'sensor',
                unique_id: '$deviceid-drying-mode',
                state_topic: '$this/drying_mode',
                name: 'Drying mode',
                icon: 'mdi:tumble-dryer',
                device_class: 'enum',
                options: DRYING_MODES.options,
            },
            set_drying_mode: {
                platform: 'select',
                unique_id: '$deviceid-set_drying_mode',
                state_topic: '$this/set_drying_mode',
                command_topic: '$this/set_drying_mode/set',
                name: 'Set drying mode',
                icon: 'mdi:tumble-dryer',
                options: DRYING_MODES.options,
            },
            set_wrinkle_care: {
                platform: 'switch',
                unique_id: '$deviceid-set_wrinkle_care',
                state_topic: '$this/set_wrinkle_care',
                command_topic: '$this/set_wrinkle_care/set',
                name: 'Set wrinkle care',
                icon: 'mdi:tshirt-crew',
            },
            downloaded_program: {
                platform: 'select',
                unique_id: '$deviceid-downloaded_program',
                state_topic: '$this/downloaded_program',
                command_topic: '$this/downloaded_program/set',
                name: 'Downloaded program',
                icon: 'mdi:download',
                options: DOWNLOAD_COURSE_ENUM.options,
            },
        })
    }

    processAABB(buf: Buffer) {
        if (this.processCommonStatus(buf, 0x20, STATUS_LENGTH, this.processState)) return
        super.processAABB(buf)
    }

    processState(s: Buffer) {
        // Record subclass-specific state before super.processState() calls publishSettings().
        this.reportedDryingMode = s[13]
        this.reportedSmartCourse = s[22]
        this.reportedWrinkleCare = (s[17] & 0x20) !== 0

        super.processState(s)

        this.publishProperty('drying_mode', DRYING_MODES.map(s[13]))
        const downloaded = DOWNLOAD_COURSE_ENUM.map(s[25])
        if (downloaded !== undefined) this.publishProperty('downloaded_program', downloaded)
        if (s[22]) this.publishProperty('smart_course', DOWNLOAD_COURSE_ENUM.map(s[22]))
    }

    protected publishSettings() {
        super.publishSettings()
        this.publishProperty('set_drying_mode', DRYING_MODES.map(this.pendingDryingMode ?? this.reportedDryingMode))
        this.publishProperty('set_wrinkle_care', (this.pendingWrinkleCare ?? this.reportedWrinkleCare) ? 'ON' : 'OFF')
    }

    protected programmeCommand() {
        const cmd = super.programmeCommand()
        cmd[7] = this.pendingDryingMode ?? this.reportedDryingMode
        cmd[12] = 0x03 | ((this.pendingWrinkleCare ?? this.reportedWrinkleCare) ? 0x20 : 0)
        cmd[14] = !this.pending.has('course') ? this.reportedSmartCourse : 0
        return cmd
    }

    private downloadCommand(spec: DownloadCourseSpec) {
        return Buffer.from([
            0xf0,
            0x25,
            0x03,
            0x15,
            spec.course,
            spec.soil,
            spec.spin,
            spec.temp,
            spec.rinse,
            spec.dry,
            0,
            0,
            0,
            spec.options,
            spec.flags,
            0,
            spec.code,
            0,
            0,
            0,
        ])
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'downloaded_program') {
            const spec = DOWNLOAD_COURSES[mqttValue]
            if (spec) this.send(this.downloadCommand(spec))
            return
        }

        if (prop === 'set_drying_mode') {
            const code = DRYING_MODES.unmap(mqttValue)
            if (code !== undefined) this.pendingDryingMode = code
            this.publishSettings()
            return
        }

        if (prop === 'set_wrinkle_care') {
            this.pendingWrinkleCare = mqttValue === 'ON'
            this.publishSettings()
            return
        }

        if (prop === 'run_programme') {
            super.setProperty(prop, mqttValue)
            this.pendingDryingMode = undefined
            this.pendingWrinkleCare = undefined
            this.publishSettings()
            return
        }

        super.setProperty(prop, mqttValue)
    }
}
