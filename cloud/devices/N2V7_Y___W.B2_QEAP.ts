import { Enum } from '@/util/enum'
import { allowExtendedType } from '@/util/casting'
import type { Connection } from '../homeassistant'
import type { Metadata } from '../thinq'
import type { Device as Thinq2Device } from '../thinq2/device'
import AABBDevice from './aabb_device'
import HADevice from './base'

// LG WX3-1208W. An extended 0x20 envelope carries one 72-byte snapshot (0xEB)
// or a previous/current record pair (0xEC).
const STATUS_REQUEST = 'F0ED112101000000180411120000'
const RECORD_LENGTH = 72
const RECORD_MARKER = 0x0a
const SOIL_OFFSET = 1
const TEMP_OFFSET = 2
const RINSE_OFFSET = 3
const SPIN_OFFSET = 4
const COURSE_OFFSET = 5
const REMAINING_TIME_OFFSET = 13
const INITIAL_TIME_OFFSET = 15
const STATE_OFFSET = 21
const TUB_CLEAN_COUNT_OFFSET = 28
const WASH_OPTIONS_OFFSET = 34
const TURBO_WASH_ON = 0x20
const FLAGS_OFFSET = 37
const DOOR_CLOSED = 0x01
const REMOTE_START_ARMED = 0x10
const DRUM_LIGHT_ON = 0x40
const ADD_GARMENT_AVAILABLE = 0x80
const DOOR_LOCK_OFFSET = 38

const STATUS = Enum.of({
    Off: 0,
    Standby: 1,
    Paused: 2,
    Detecting: 3,
    Washing: 11,
    Rinsing: 12,
    Spinning: 14,
    End: 16,
    'Start ready': 64,
})

const COURSES = Enum.of({
    Cotton: 0x2e,
    'Cotton Eco': 0x13,
    'AI Wash': 0x72,
    Duvet: 0x1b,
    'Mixed Fabric': 0x2b,
    'Quick 14': 0x4b,
    'Easy Care': 0x1d,
    Wool: 0x5e,
    'Microplastic Care': 0x88,
    Sportswear: 0x4f,
    'Allergy Care': 0x04,
    'Download Cycle': 0xff,
})

// Zero is NO_TEMP. The washer also reports it after the heating phase.
const TEMPERATURES = Enum.of({
    Cold: 8,
    '20 °C': 1,
    '30 °C': 2,
    '40 °C': 3,
    '60 °C': 5,
    '95 °C': 6,
})

const RINSES = Enum.of({
    'No rinse': 0,
    '1 rinse': 1,
    '2 rinses': 2,
    '3 rinses': 3,
    '4 rinses': 4,
})

// LG reports NO_SOILWASH (0) when there is no soil setting, including during spin.
const SOIL_LEVELS = Enum.of({ Normal: 3 })

const SPINS = Enum.of({
    'No spin': 0,
    '400 rpm': 1,
    '600 rpm': 2,
    '800 rpm': 4,
    '1000 rpm': 6,
    '1200 rpm': 8,
    'Drain only': 12,
})

const SETTINGS = {
    temp: { name: 'Set temperature', icon: 'mdi:thermometer', values: TEMPERATURES },
    spin: { name: 'Set spin', icon: 'mdi:autorenew', values: SPINS },
    rinse: { name: 'Set rinse', icon: 'mdi:water', values: RINSES },
}
const SETTING_FIELDS = ['temp', 'spin', 'rinse'] as const
type Setting = (typeof SETTING_FIELDS)[number]
type ProgrammeSettings = Record<Setting, number>
type StagedProgramme = ProgrammeSettings & { course: number }
type Programme = {
    defaults: ProgrammeSettings
    options: Record<Setting, readonly number[]>
    turboWash: 0 | 1
}

// Only courses with a captured configured Start. Within those courses, use the
// shared field encoding and confirmed panel enum values that the model permits.
// Drain only, zero rinses and five rinses have no confirmed Start semantics.
const WASH_SPINS = [1, 2, 4, 6, 8]
const WASH_RINSES = [1, 2, 3, 4]
const PROGRAMMES = new Map<number, Programme>([
    [
        COURSES.inverse['Quick 14'],
        {
            defaults: { temp: 1, spin: 1, rinse: 2 },
            options: { temp: [1, 2, 3], spin: WASH_SPINS, rinse: WASH_RINSES },
            turboWash: 1,
        },
    ],
    [
        COURSES.inverse.Cotton,
        {
            defaults: { temp: 3, spin: 8, rinse: 2 },
            options: { temp: [8, 1, 2, 3, 5, 6], spin: WASH_SPINS, rinse: WASH_RINSES },
            turboWash: 0,
        },
    ],
])

function programmeCommand(profile: StagedProgramme, programme: Programme) {
    const fields = [
        0x0a,
        profile.course,
        0x1e,
        3, // Normal soil.
        0x1f,
        profile.temp,
        0x21,
        profile.spin,
        0x20,
        profile.rinse,
        0x34,
        0, // Pre-wash off.
        0x35,
        programme.turboWash,
        0x7f,
        0,
        0, // No delay.
        0x03,
        1, // Start.
    ]
    return Buffer.from([0xf0, 0xe5, 0x00, 0x02, 0x01, 0xff, 9, ...fields])
}

const BUTTONS = new Map([
    ['run_programme', { name: 'Run programme', icon: 'mdi:play-box-outline' }],
    [
        'pause',
        {
            name: 'Pause',
            icon: 'mdi:pause-circle-outline',
            body: Buffer.from('F0E5000201FF010302', 'hex'),
        },
    ],
    [
        'resume',
        {
            name: 'Resume',
            icon: 'mdi:play-pause',
            body: Buffer.from('F0E5000201FF010303', 'hex'),
        },
    ],
    [
        'power_off',
        {
            name: 'Power off',
            icon: 'mdi:power-off',
            body: Buffer.from('F0E5000201FF010200', 'hex'),
        },
    ],
])

function commandAvailability(id: string) {
    return {
        availability: [
            { topic: '$this/availability' },
            { topic: '$rethink/availability' },
            { topic: '$this/' + id + '-available' },
        ],
        availability_mode: 'all' as const,
    }
}

function selectComponent(id: string, name: string, icon: string, options: string[], availability = id) {
    return {
        platform: 'select',
        unique_id: '$deviceid-' + id,
        state_topic: '$this/' + id,
        command_topic: '$this/' + id + '/set',
        retain: false,
        name,
        icon,
        options,
        ...commandAvailability(availability),
    }
}

function commandComponents() {
    return Object.fromEntries(
        Array.from(BUTTONS, ([id, { name, icon }]) => [
            id,
            {
                platform: 'button',
                unique_id: '$deviceid-' + id,
                command_topic: '$this/' + id + '/set',
                payload_press: '',
                retain: false,
                name,
                icon,
                ...commandAvailability(id),
            },
        ]),
    )
}

export default class Device extends AABBDevice {
    private status?: { state: number; armed: boolean }
    private staged?: StagedProgramme
    private readonly selectors: Record<string, ReturnType<typeof selectComponent>> = {
        set_course: selectComponent(
            'set_course',
            'Set course',
            'mdi:tune-vertical',
            COURSES.options.filter((course) => PROGRAMMES.has(COURSES.inverse[course])),
        ),
        ...Object.fromEntries(
            SETTING_FIELDS.map((field) => {
                const { name, icon } = SETTINGS[field]
                const id = 'set_' + field
                return [id, selectComponent(id, name, icon, [], 'run_programme')]
            }),
        ),
    }

    constructor(ha: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(ha, thinq, true, { strictFraming: true })
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Washer' }),
                components: {
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATUS.options,
                    },
                    course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        name: 'Course',
                        icon: 'mdi:pin-outline',
                        device_class: 'enum',
                        options: COURSES.options,
                    },
                    temp: {
                        platform: 'sensor',
                        unique_id: '$deviceid-temp',
                        state_topic: '$this/temp',
                        name: 'Temperature',
                        icon: 'mdi:thermometer',
                        device_class: 'enum',
                        options: TEMPERATURES.options,
                    },
                    spin: {
                        platform: 'sensor',
                        unique_id: '$deviceid-spin',
                        state_topic: '$this/spin',
                        name: 'Spin',
                        icon: 'mdi:autorenew',
                        device_class: 'enum',
                        options: SPINS.options,
                    },
                    rinse: {
                        platform: 'sensor',
                        unique_id: '$deviceid-rinse',
                        state_topic: '$this/rinse',
                        name: 'Rinse',
                        icon: 'mdi:water-sync',
                        device_class: 'enum',
                        options: RINSES.options,
                    },
                    soil: {
                        platform: 'sensor',
                        unique_id: '$deviceid-soil',
                        state_topic: '$this/soil',
                        name: 'Soil level',
                        icon: 'mdi:liquid-spot',
                        device_class: 'enum',
                        options: SOIL_LEVELS.options,
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        name: 'Remaining time',
                        icon: 'mdi:timer-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    initial_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-initial_time',
                        state_topic: '$this/initial_time',
                        name: 'Initial time',
                        icon: 'mdi:timer-sand',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    door: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door',
                        state_topic: '$this/door',
                        name: 'Door',
                        device_class: 'door',
                    },
                    door_lock: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-door_lock',
                        state_topic: '$this/door_lock',
                        name: 'Door lock',
                        device_class: 'lock',
                    },
                    drum_light: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-drum_light',
                        state_topic: '$this/drum_light',
                        name: 'Drum light',
                        icon: 'mdi:lightbulb',
                        entity_category: 'diagnostic',
                    },
                    remote_start: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-remote_start',
                        state_topic: '$this/remote_start',
                        name: 'Remote start',
                        icon: 'mdi:play-circle-outline',
                    },
                    add_garment: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-add_garment',
                        state_topic: '$this/add_garment',
                        name: 'Add garment',
                        icon: 'mdi:tshirt-crew',
                    },
                    turbo_wash: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-turbo_wash',
                        state_topic: '$this/turbo_wash',
                        name: 'TurboWash',
                        icon: 'mdi:rocket-launch',
                    },
                    tub_clean_count: {
                        platform: 'sensor',
                        unique_id: '$deviceid-tub_clean_count',
                        state_topic: '$this/tub_clean_count',
                        name: 'Washes since drum clean',
                        icon: 'mdi:washing-machine-alert',
                        // TCLCount is the tub-clean reminder counter, which can reset.
                        entity_category: 'diagnostic',
                    },
                    ...commandComponents(),
                    ...this.selectors,
                },
            }),
        )
    }

    override publishConfig() {
        if (!this.config) return
        // A modem connection alone can leave retained readings from the previous session.
        this.HA.publishProperty(this.id, 'availability', this.status ? 'online' : 'offline')
        this.publishCommandAvailability()
        this.HA.publishConfig(this.id, this.config)
        for (const id of Object.keys(this.selectors)) this.publishCache.delete(id)
        this.publishStaged()
    }

    override drop() {
        this.status = undefined
        super.drop()
        this.setStaged(undefined)
        this.publishCommandAvailability()
    }

    override setProperty(prop: string, value: string, retained = false) {
        // A subscription replay must not stage settings or operate the washer. MQTT 3.1.1 clears
        // RETAIN on live deliveries to existing subscribers, so publish commands without retention.
        if (retained) return
        if (BUTTONS.has(prop)) {
            if (value !== '' || !this.commandAvailable(prop)) return
            if (prop === 'run_programme') {
                const profile = this.staged
                const programme = this.stagedProgramme()
                if (
                    !profile ||
                    !programme ||
                    !SETTING_FIELDS.every((field) => programme.options[field].includes(profile[field]))
                )
                    return
                this.send(programmeCommand(profile, programme))
                // A second press requires a fresh selection or a return to armed Standby.
                this.setStaged(undefined)
                this.publishCommandAvailability()
            } else {
                const body = BUTTONS.get(prop)?.body
                if (body) this.send(body)
            }
            return
        }
        if (!this.canStage()) return
        if (prop === 'set_course') {
            const course = COURSES.unmap(value)
            if (course !== undefined) {
                this.stageCourse(course)
                this.publishCommandAvailability()
            }
            return
        }
        const profile = this.staged
        const programme = this.stagedProgramme()
        const field = SETTING_FIELDS.find((field) => prop === 'set_' + field)
        if (!profile || !programme || !field) return
        const code = SETTINGS[field].values.unmap(value)
        if (code !== undefined && programme.options[field].includes(code)) this.setStaged({ ...profile, [field]: code })
    }

    private canStage() {
        return this.status?.armed === true && this.status.state === STATUS.inverse.Standby
    }

    private stageCourse(course: number) {
        const programme = PROGRAMMES.get(course)
        if (!programme || this.staged?.course === course) return
        this.setStaged({ course, ...programme.defaults })
    }

    private stagedProgramme() {
        return this.staged && PROGRAMMES.get(this.staged.course)
    }

    private setStaged(profile: StagedProgramme | undefined) {
        const previousCourse = this.staged?.course
        this.staged = profile
        if (previousCourse !== profile?.course) {
            const programme = this.stagedProgramme()
            for (const field of SETTING_FIELDS) {
                const { values } = SETTINGS[field]
                this.selectors['set_' + field].options = values.options.filter((label) =>
                    programme?.options[field].includes(values.unmap(label) ?? -1),
                )
            }
            if (this.config) this.HA.publishConfig(this.id, this.config)
        }
        this.publishStaged()
    }

    private publishStaged() {
        this.publishProperty('set_course', this.staged && COURSES.map(this.staged.course))
        for (const field of SETTING_FIELDS) {
            this.publishProperty('set_' + field, this.staged && SETTINGS[field].values.map(this.staged[field]))
        }
    }

    private commandAvailable(id: string) {
        const status = this.status
        if (!status?.armed) return false
        const { state } = status
        const phases = STATUS.inverse
        switch (id) {
            case 'run_programme':
                return this.canStage() && this.staged !== undefined
            case 'pause':
                return state === phases.Washing || state === phases.Rinsing
            case 'resume':
                return state === phases.Paused
            case 'power_off':
                return state === phases.Detecting || state === phases.Washing || state === phases.Spinning
            default:
                return false
        }
    }

    private publishCommandAvailability() {
        for (const id of BUTTONS.keys())
            this.HA.publishProperty(this.id, id + '-available', this.commandAvailable(id) ? 'online' : 'offline')
        this.HA.publishProperty(this.id, 'set_course-available', this.canStage() ? 'online' : 'offline')
    }

    override start() {
        // An idle washer may report no status until asked for a snapshot.
        this.send(Buffer.from(STATUS_REQUEST, 'hex'))
    }

    override processAABB(buf: Buffer) {
        this.processEnvelopedStatus(buf, 0x20, RECORD_LENGTH, this.processStatus)
    }

    private processStatus(record: Buffer) {
        if (record[0] !== RECORD_MARKER) return

        const state = record[STATE_OFFSET]
        const course = record[COURSE_OFFSET]
        const flags = record[FLAGS_OFFSET]
        const armed = (flags & REMOTE_START_ARMED) !== 0
        this.publishProperty('status', STATUS.map(state))
        this.publishProperty('course', COURSES.map(course))
        this.publishProperty('temp', TEMPERATURES.map(record[TEMP_OFFSET]))
        this.publishProperty('spin', SPINS.map(record[SPIN_OFFSET]))
        this.publishProperty('rinse', RINSES.map(record[RINSE_OFFSET]))
        this.publishProperty('soil', SOIL_LEVELS.map(record[SOIL_OFFSET]))
        this.publishProperty('tub_clean_count', record[TUB_CLEAN_COUNT_OFFSET])
        this.publishProperty('remaining_time', record.readUInt16BE(REMAINING_TIME_OFFSET))
        this.publishProperty('initial_time', record.readUInt16BE(INITIAL_TIME_OFFSET))
        this.publishProperty('door', flags & DOOR_CLOSED ? 'OFF' : 'ON')
        this.publishProperty('drum_light', flags & DRUM_LIGHT_ON ? 'ON' : 'OFF')
        this.publishProperty('remote_start', armed ? 'ON' : 'OFF')
        this.publishProperty('add_garment', flags & ADD_GARMENT_AVAILABLE ? 'ON' : 'OFF')
        this.publishProperty('turbo_wash', record[WASH_OPTIONS_OFFSET] & TURBO_WASH_ON ? 'ON' : 'OFF')
        // HA's lock binary sensor is on when unlocked.
        const lock = record[DOOR_LOCK_OFFSET]
        this.publishProperty('door_lock', lock === 0 ? 'ON' : lock === 1 ? 'OFF' : undefined)

        const previous = this.status
        const wasStaging = this.canStage()
        this.status = { state, armed }
        if (wasStaging && !this.canStage()) this.setStaged(undefined)
        if (!wasStaging && this.canStage()) this.stageCourse(course)
        if (!previous || previous.state !== state || previous.armed !== armed) {
            this.publishCommandAvailability()
        }
        if (!previous) this.HA.publishProperty(this.id, 'availability', 'online')
    }
}
