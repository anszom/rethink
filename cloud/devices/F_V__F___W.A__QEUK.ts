import { Enum } from '@/util/enum'
import { allowExtendedType } from '@/util/casting'
import type { DeviceDiscovery } from '../homeassistant'
import { ERRORS, TEMPERATURES, SPINS, DRYING_MODES, RINSES, SOIL_LEVELS, SMART_COURSES } from './washer_common'
import Base from './F_V__F___W.B__QEUK'

const STATUS = Enum.of({
    Off: 0,
    Standby: 1,
    Paused: 2,
    Delayed: 3,
    Detecting: 4,
    Washing: 6,
    Rinsing: 7,
    Spinning: 8,
    Drying: 9,
    End: 10,
    'Cool down': 11,
    'Rinse hold': 12,
    Refreshing: [14, 15],
    Demo: 16,
    Error: 18,
})

// LG FV1450H2K (Vivace washer/dryer): same status enum and 14-position dial layout (Cotton+ = 0x04) as
// F_V__F___W.B__QEUK, but emits 30-byte 0x20 status records with no Wh energy counter at [30..31].
// Option and lock bitfields match Y_V8_Y___W.B32QEUK; [25] holds the persistent download slot
// content as on Y_VB_Y___W.B32QEUK.
export default class Device extends Base {
    setConfig(config: DeviceDiscovery) {
        const components = { ...config.components }
        delete components.energy

        super.setConfig(
            allowExtendedType({
                ...config,
                components: {
                    ...components,
                    cycles: {
                        platform: 'sensor',
                        unique_id: '$deviceid-cycles',
                        state_topic: '$this/cycles',
                        name: 'Tub clean count',
                        icon: 'mdi:counter',
                        entity_category: 'diagnostic',
                    },
                    soil: {
                        platform: 'sensor',
                        unique_id: '$deviceid-soil',
                        state_topic: '$this/soil',
                        name: 'Soil level',
                        icon: 'mdi:washing-machine',
                        device_class: 'enum',
                        options: SOIL_LEVELS.options,
                    },
                    rinse: {
                        platform: 'sensor',
                        unique_id: '$deviceid-rinse',
                        state_topic: '$this/rinse',
                        name: 'Rinse',
                        icon: 'mdi:water',
                        device_class: 'enum',
                        options: RINSES.options,
                    },
                    reserve_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-reserve_time',
                        state_topic: '$this/reserve_time',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        name: 'Reserve time',
                        icon: 'mdi:timer-sand',
                    },
                    turbowash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-turbowash',
                        state_topic: '$this/turbowash',
                        name: 'TurboWash',
                        icon: 'mdi:rocket-launch',
                    },
                    eco_hybrid: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-eco_hybrid',
                        state_topic: '$this/eco_hybrid',
                        name: 'EcoHybrid',
                        icon: 'mdi:leaf',
                    },
                    prewash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-prewash',
                        state_topic: '$this/prewash',
                        name: 'Pre-wash',
                        icon: 'mdi:water-plus-outline',
                    },
                    steam: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-steam',
                        state_topic: '$this/steam',
                        name: 'Steam',
                        icon: 'mdi:kettle-steam',
                    },
                    wrinkle_care: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-wrinkle_care',
                        state_topic: '$this/wrinkle_care',
                        name: 'Wrinkle care',
                        icon: 'mdi:tshirt-crew',
                    },
                    child_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-child_lock',
                        state_topic: '$this/child_lock',
                        name: 'Child lock',
                        device_class: 'lock',
                    },
                    ai_dd: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-ai_dd',
                        state_topic: '$this/ai_dd',
                        name: 'AI DD',
                        icon: 'mdi:brain',
                    },
                    smart_course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-smart_course',
                        state_topic: '$this/smart_course',
                        name: 'Downloaded course',
                        icon: 'mdi:cloud-download-outline',
                        device_class: 'enum',
                        options: SMART_COURSES.options,
                    },
                    downloaded_program: {
                        platform: 'sensor',
                        unique_id: '$deviceid-downloaded_program',
                        state_topic: '$this/downloaded_program',
                        name: 'Downloaded program',
                        icon: 'mdi:cloud-download-outline',
                        device_class: 'enum',
                        entity_category: 'diagnostic',
                        options: SMART_COURSES.options,
                    },
                },
            }),
        )
    }

    processAABB(buf: Buffer) {
        if (this.processEnvelopedStatus(buf, 0x20, 30, this.processStatus)) return
        if (this.processCommonStatus(buf, 0x20, 30, this.processStatus)) return
        super.processAABB(buf)
    }

    processStatus(buf: Buffer) {
        const status = buf[2]
        const time_remain = buf[3] * 60 + buf[4]
        const time_initial = buf[5] * 60 + buf[6]
        const course = buf[7]
        const error = buf[8]
        const soil = buf[9]
        const spin = buf[10]
        const temp = buf[11]
        const rinse = buf[12]
        const drying_mode = buf[13]
        const time_reserve = buf[14] * 60 + buf[15]
        const options = buf[16]
        const lock_status = buf[17]
        const aidd = buf[18]
        const smart_course = buf[22]
        const cycles = buf[23]
        const downloaded_program = buf[25]

        this.publishProperty('power', status > 0 ? 'ON' : 'OFF')
        this.publishProperty('error_message', ERRORS.map(error))
        this.publishProperty('error', error ? 'ON' : 'OFF')
        this.publishProperty('status', STATUS.map(status))
        const courseName = this.courses.map(course)
        if (course && courseName === undefined) this.log('undecoded course', course.toString(16))
        this.publishProperty('course', courseName)
        const smartCourseName = SMART_COURSES.map(smart_course)
        if (smart_course && smartCourseName === undefined) {
            this.log('undecoded smart course', smart_course.toString(16))
        }
        this.publishProperty('smart_course', smartCourseName)
        this.publishProperty('downloaded_program', SMART_COURSES.map(downloaded_program))
        this.publishProperty('soil', SOIL_LEVELS.map(soil))
        this.publishProperty('spin', SPINS.map(spin))
        this.publishProperty('temp', TEMPERATURES.map(temp))
        this.publishProperty('rinse', RINSES.map(rinse))
        this.publishProperty('drying_mode', DRYING_MODES.map(drying_mode))
        this.publishProperty('turbowash', options & 0x01 ? 'ON' : 'OFF')
        this.publishProperty('eco_hybrid', options & 0x08 ? 'ON' : 'OFF')
        this.publishProperty('prewash', options & 0x40 ? 'ON' : 'OFF')
        this.publishProperty('steam', options & 0x80 ? 'ON' : 'OFF')
        this.publishProperty('wrinkle_care', lock_status & 0x20 ? 'ON' : 'OFF')
        this.publishProperty('ai_dd', aidd & 0x01 ? 'ON' : 'OFF')
        this.publishProperty('cycles', cycles)
        this.publishProperty('remote_start', lock_status & 0x02 ? 'ON' : 'OFF')
        this.publishProperty('door_lock', !(lock_status & 0x40) ? 'ON' : 'OFF') // inverted logic, OFF=locked
        this.publishProperty('child_lock', !(lock_status & 0x80) ? 'ON' : 'OFF') // inverted logic, OFF=locked
        this.publishProperty('initial_time', time_initial)
        this.publishProperty('remaining_time', time_remain)
        this.publishProperty('reserve_time', time_reserve)
    }
}
