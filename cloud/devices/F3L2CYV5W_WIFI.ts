import HADevice from './base'
import T1Device from './t1_device'
import { Device as Thinq1Device } from '../thinq1/device'
import { type Connection } from '../homeassistant'
import { allowExtendedType } from '@/util/casting'
import { Enum } from '@/util/enum'
import { type Metadata } from '../thinq'

// LG WM3700HWA front-load washer (ThinQ1, deviceType 201).
//
// The 24-byte record and the tables below come from this model's modelJson. The door lock bit isn't in
// there; it was found by watching a wash being started, paused, resumed and finished.

const STATUS_LENGTH = 24

const STATES = Enum.of({
    Off: 0,
    Initial: 5,
    Paused: 6,
    Reserved: 10,
    Detecting: 20,
    Running: 23,
    Prewash: 24,
    Rinsing: 30,
    'Rinse hold': 31,
    Spinning: 40,
    Drying: 50,
    End: 60,
    'Fresh care': 61,
})

const STATE_OFF = 0
const STATE_INITIAL = 5
const STATE_PAUSED = 6
const STATE_END = 60
const STARTABLE_STATES = new Set([STATE_INITIAL, STATE_PAUSED])
const IDLE_STATES = new Set([STATE_OFF, STATE_INITIAL, STATE_PAUSED, STATE_END])

const COURSES = Enum.of({
    'Tub Clean': 1,
    Allergiene: 2,
    Sanitary: 3,
    Bedding: 4,
    'Heavy Duty': 5,
    Normal: 6,
    'Bright Whites': 7,
    'Perm. Press': 8,
    Delicates: 9,
    Towels: 10,
    'Speed Wash': 11,
    Downloaded: 12,
})

// The start command wants a second course number as well. The modelJson pairs them up; the downloaded
// course has no pairing, so it can't be started remotely.
const OP_COURSES: Record<number, number> = {
    1: 13,
    2: 3,
    3: 2,
    4: 4,
    5: 7,
    6: 6,
    7: 8,
    8: 5,
    9: 10,
    10: 14,
    11: 12,
}

const ERRORS = Enum.of({
    OK: 0,
    'Door lock error (DE2)': 1,
    'No fill error (IE)': 2,
    'Not draining error (OE)': 3,
    'Out of balance error (UE)': 4,
    'Overfill error (FE)': 5,
    'Water sensor error (PE)': 6,
    'Thermistor error (tE)': 7,
    'Locked motor error (LE)': 8,
    'CE error': 9,
    'dHE error': 10,
    'Power failure error (PF)': 11,
    'Freeze error (FF)': 12,
    'dCE error': 13,
    'AE error': 14,
    'EEPROM error (EE)': 15,
    'Suds error (Sud)': 16,
    'Door open error (DE1)': 17,
    'Sliding lid open error (LOE)': 18,
    'PS error': 19,
})

const SOIL = Enum.of({ Light: 1, 'Light-Normal': 2, Normal: 3, 'Normal-Heavy': 4, Heavy: 5 })
const SPIN = Enum.of({ 'No Spin': 1, Low: 2, Medium: 3, High: 4, 'Extra High': 5 })
const TEMPERATURE = Enum.of({ 'Tap Cold': 1, Cold: 2, 'Eco Warm': 3, Warm: [4, 5], Hot: 6, 'Extra Hot': 7 })

// [property, name, icon, record offset, bit mask]
const OPTIONS: [string, string, string, number, number][] = [
    ['steam', 'Steam', 'mdi:kettle-steam', 14, 0x04],
    ['pre_wash', 'Pre Wash', 'mdi:water-outline', 14, 0x08],
    ['extra_rinse', 'Extra Rinse', 'mdi:water-plus-outline', 14, 0x40],
    ['fresh_care', 'Fresh Care', 'mdi:air-filter', 15, 0x01],
    ['cold_wash', 'Cold Wash', 'mdi:snowflake', 15, 0x10],
    ['remote_start', 'Remote start', 'mdi:play-circle-outline', 15, 0x80],
]

const REMOTE_START_MASK = 0x80
const DOOR_LOCKED_MASK = 0x02
const EXTRA_RINSE_COUNT_MASK = 0xf0
const START_INITIAL_BIT = 0x20 // set in the modelJson's sample start command
const START_LENGTH = 21

function enumSensor(prop: string, name: string, icon: string, options: string[]) {
    return {
        platform: 'sensor',
        device_class: 'enum',
        icon,
        unique_id: `$deviceid-${prop}`,
        state_topic: `$this/${prop}`,
        name,
        options,
    }
}

function button(prop: string, name: string, icon: string) {
    return {
        platform: 'button',
        icon,
        unique_id: `$deviceid-${prop}`,
        command_topic: `$this/${prop}/set`,
        availability: [
            { topic: '$this/availability' },
            { topic: '$rethink/availability' },
            { topic: `$this/${prop}_available` },
        ],
        availability_mode: 'all',
        name,
    }
}

function durationSensor(prop: string, name: string) {
    return {
        platform: 'sensor',
        device_class: 'duration',
        unit_of_measurement: 'min',
        unique_id: `$deviceid-${prop}`,
        state_topic: `$this/${prop}`,
        name,
    }
}

export default class Device extends T1Device {
    status: Buffer | undefined

    constructor(HA: Connection, thinq: Thinq1Device, meta: Metadata) {
        super(HA, thinq, meta)
        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Washer' }),
                components: {
                    status: enumSensor('status', 'Status', 'mdi:washing-machine', STATES.options),
                    course: enumSensor('course', 'Cycle', 'mdi:pin-outline', COURSES.options),
                    soil: enumSensor('soil', 'Soil', 'mdi:water-opacity', SOIL.options),
                    spin: enumSensor('spin', 'Spin', 'mdi:autorenew', SPIN.options),
                    temperature: enumSensor('temperature', 'Wash Temperature', 'mdi:thermometer', TEMPERATURE.options),
                    remaining_time: durationSensor('remaining_time', 'Remaining Time'),
                    initial_time: durationSensor('initial_time', 'Initial Time'),
                    error: {
                        ...enumSensor('error', 'Error', 'mdi:alert-circle-outline', ERRORS.options),
                        entity_category: 'diagnostic',
                    },
                    tub_clean_count: {
                        platform: 'sensor',
                        entity_category: 'diagnostic',
                        icon: 'mdi:counter',
                        unique_id: '$deviceid-tub_clean_count',
                        state_topic: '$this/tub_clean_count',
                        name: 'Washes since Tub Clean',
                    },
                    door_lock: {
                        platform: 'binary_sensor',
                        device_class: 'lock', // ON means unlocked
                        unique_id: '$deviceid-door_lock',
                        state_topic: '$this/door_lock',
                        name: 'Door lock',
                    },
                    start: button('start', 'Start', 'mdi:play'),
                    pause: button('pause', 'Pause', 'mdi:pause'),
                    ...Object.fromEntries(
                        OPTIONS.map(([prop, name, icon]) => [
                            prop,
                            {
                                platform: 'binary_sensor',
                                icon,
                                unique_id: `$deviceid-${prop}`,
                                state_topic: `$this/${prop}`,
                                name,
                            },
                        ]),
                    ),
                },
            }),
        )
        // Don't let a retained 'online' enable the buttons before the first status arrives
        this.publishProperty('start_available', 'offline')
        this.publishProperty('pause_available', 'offline')
    }

    onStatus(buf: Buffer) {
        if (buf.length < STATUS_LENGTH) return

        this.publishProperty('status', STATES.map(buf[0]))
        this.status = Buffer.from(buf)

        // A stray minute is left behind at the end of a wash, and when switched off
        const off = buf[0] === STATE_OFF || buf[0] === STATE_END
        this.publishProperty('remaining_time', off ? 0 : buf[1] * 60 + buf[2])
        this.publishProperty('initial_time', off ? 0 : buf[3] * 60 + buf[4])
        // The course and its settings are zero until the dial or a button is touched
        this.publishProperty('course', COURSES.map(buf[5]))
        this.publishProperty('error', ERRORS.map(buf[6]))
        this.publishProperty('soil', SOIL.map(buf[7]))
        this.publishProperty('spin', SPIN.map(buf[8]))
        this.publishProperty('temperature', TEMPERATURE.map(buf[9]))
        this.publishProperty('tub_clean_count', buf[21])
        for (const [prop, , , offset, mask] of OPTIONS) this.publishProperty(prop, buf[offset] & mask ? 'ON' : 'OFF')
        this.publishProperty('door_lock', buf[16] & DOOR_LOCKED_MASK ? 'OFF' : 'ON')
        this.publishProperty('start_available', this.encodeStart() ? 'online' : 'offline')
        this.publishProperty('pause_available', this.canPause() ? 'online' : 'offline')
    }

    setProperty(prop: string, mqttValue: string) {
        if (prop === 'start') {
            const data = this.encodeStart()
            if (data)
                this.sendCommand({
                    CmdOpt: 'Operation',
                    Value: 'Start',
                    Format: 'B64',
                    Data: data.toString('base64'),
                })
        } else if (prop === 'pause' && this.canPause()) {
            this.sendCommand({ CmdOpt: 'Operation', Value: 'Stop', Format: 'B64', Data: '' })
        }
    }

    canPause() {
        return this.status !== undefined && !IDLE_STATES.has(this.status[0])
    }

    // Starts what is set on the panel. Like the LG app, only when Remote Start has been turned on there.
    // There is no resume command: a paused wash is resumed by starting it again.
    encodeStart() {
        const status = this.status
        if (!status || !STARTABLE_STATES.has(status[0]) || !(status[15] & REMOTE_START_MASK)) return
        const opCourse = OP_COURSES[status[5]]
        if (opCourse === undefined) return

        const data = Buffer.alloc(START_LENGTH)
        data[0] = status[5] // course
        data[1] = status[7] // soil
        data[2] = status[8] // spin
        data[3] = status[9] // temperature
        data[4] = status[10] & EXTRA_RINSE_COUNT_MASK
        data[7] = status[14]
        data[8] = status[15] & ~REMOTE_START_MASK
        data[9] = START_INITIAL_BIT
        data[10] = opCourse
        return data
    }
}
