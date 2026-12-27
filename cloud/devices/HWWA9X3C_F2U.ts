import AABBDevice from './aabb_device'
import type { Connection } from '../homeassistant'
import type { Metadata } from '../thinq'
import type { Device as Thinq2Device } from '../thinq2/device'
import { Enum } from '@/util/enum'

const STATUS_CLASS = 0xd2
const CONFIG_RECORD_SIZE = 45
const CONFIG_RECORD_BODY_SIZE = 43
const STATUS_OFFSET = 2
const STATUS = Enum.of({ Standby: 1, Cleaning: 2, Charging: 3, Charged: 4, 'Emptying dust': 5 })
const CLEANING_MODE_OFFSET = 3
const CLEANING_MODE = Enum.of({ Off: 1, Eco: 6, Normal: 2, High: 3, Turbo: 4 })
const REMAINING_TIME_OFFSET = 15
const REMAINING_TIME_UNAVAILABLE = 0xffff
const AUTO_PAUSE_OFFSET = 40
const AUTO_PAUSE = Enum.of({ OFF: 0, ON: 1 })
// The sub battery sits in the station, so it reads as absent while the vacuum is off the station.
const SUB_BATTERY_OFFSET = 33
const SUB_BATTERY = Enum.of({ Absent: 0, Full: 1, High: 2, Medium: 3, Low: 4 })
const BATTERY_RECORD_SIZES = new Set([117, 158])
const BATTERY_PERCENT_OFFSET = 54
const NOZZLE_RECORD_SIZE = 158
const NOZZLE_EVENT_OFFSET = 0
const NOZZLE_RUN_ENDED = 2
const NOZZLE_OFFSET = 40
// Start and auto-pause reports can carry 0 for a powered nozzle; only the end-of-run value is stable.
// Unpowered attachments such as the bedding head report the same 0 as no nozzle.
const NOZZLES = Enum.of({ 'Other or none': 0, Floor: 1, 'Wet mop': 3 })
const CLEANING_RECORD_SIZE = 70
const CLEANING_SECONDS_OFFSET = 11

// Offsets refer to the current config record, including its two-byte size prefix.
const SETTINGS = {
    battery_life_extension: {
        name: 'Battery life extension',
        icon: 'mdi:battery-heart-outline',
        offset: 19,
        command: 0x07,
        values: Enum.of({ OFF: 1, ON: 2 }),
        switch: true,
    },
    ai_standard_suction: {
        name: 'AI standard suction',
        icon: 'mdi:robot-outline',
        offset: 42,
        command: 0x12,
        values: Enum.of({ OFF: 1, ON: 2 }),
        switch: true,
    },
    charging_display_brightness: {
        name: 'Charging display brightness',
        offset: 14,
        command: 0x05,
        values: Enum.of({ 'Very bright': 1, Bright: 2, Normal: 3, Dim: 4 }),
        icon: 'mdi:brightness-6',
    },
    start_suction: {
        name: 'Starting suction power',
        icon: 'mdi:vacuum-outline',
        offset: 10,
        command: 0x02,
        values: Enum.of({ Eco: 4, Normal: 1, Turbo: 3, High: 2 }),
    },
    default_mop_mode: {
        name: 'Default mop mode',
        icon: 'mdi:broom',
        offset: 8,
        command: 0x01,
        values: Enum.of({ 'Mop only': 1, 'Mop and vacuum': 2 }),
    },
    default_water_supply: {
        name: 'Default water supply',
        icon: 'mdi:water',
        offset: 26,
        command: 0x0c,
        values: Enum.of({ 'Level 1': 2, 'Level 2': 3 }),
    },
    default_steam_mode: {
        name: 'Default steam mode',
        icon: 'mdi:heat-wave',
        offset: 27,
        command: 0x0d,
        values: Enum.of({ Steam: 3, 'Warm-water mop': 2 }),
    },
    dust_emptying_melody: {
        name: 'Dust emptying melody',
        icon: 'mdi:trash-can-outline',
        offset: 21,
        command: 0x09,
        values: Enum.of({ Sprout: 2, Butterfly: 3, Dew: 1 }),
    },
    // The model calls this dustEmptyingMode: MANUAL=1, AUTO=2.
    automatic_dust_emptying: {
        name: 'Automatic dust emptying',
        icon: 'mdi:delete-restore',
        offset: 20,
        command: 0x08,
        values: Enum.of({ OFF: 1, ON: 2 }),
        switch: true,
    },
    auto_stop_and_go: {
        name: 'Auto Stop & Go',
        icon: 'mdi:play-pause',
        offset: 39,
        command: 0x11,
        values: Enum.of({ ON: 2, OFF: 1 }),
        switch: true,
    },
    charging_sound_volume: {
        name: 'Charging sound volume',
        icon: 'mdi:volume-high',
        offset: 12,
        command: 0x04,
        values: Enum.of({ Medium: 2, Low: 3, High: 1 }),
    },
    charging_melody: {
        name: 'Charging melody',
        icon: 'mdi:music-note',
        offset: 11,
        command: 0x03,
        values: Enum.of({ Lucky: 1, Ice: 3, Breeze: 4, Nebula: 5, Marble: 2 }),
    },
}

export default class HWWA9X3C_F2U extends AABBDevice {
    constructor(HA: Connection, thinq: Thinq2Device, meta: Metadata) {
        super(HA, thinq, true)
        const components = Object.fromEntries(
            Object.entries(SETTINGS).map(([id, setting]) => [
                id,
                {
                    platform: 'switch' in setting ? 'switch' : 'select',
                    unique_id: `$deviceid-${id}`,
                    name: setting.name,
                    state_topic: `$this/${id}`,
                    command_topic: `$this/${id}/set`,
                    entity_category: 'config',
                    icon: setting.icon,
                    ...('switch' in setting
                        ? { payload_on: 'ON', payload_off: 'OFF' }
                        : { options: setting.values.options }),
                },
            ]),
        )
        const battery = {
            platform: 'sensor',
            unique_id: '$deviceid-battery',
            name: 'Battery',
            state_topic: '$this/battery',
            device_class: 'battery',
            state_class: 'measurement',
            unit_of_measurement: '%',
        }
        const lastCleaningDuration = {
            platform: 'sensor',
            unique_id: '$deviceid-last_cleaning_duration',
            name: 'Last cleaning duration',
            state_topic: '$this/last_cleaning_duration',
            device_class: 'duration',
            unit_of_measurement: 's',
            icon: 'mdi:timer-outline',
        }
        const emptyDust = {
            platform: 'button',
            unique_id: '$deviceid-empty_dust',
            name: 'Start dust emptying',
            command_topic: '$this/empty_dust/set',
            payload_press: 'PRESS',
            icon: 'mdi:trash-can-outline',
        }
        const status = {
            platform: 'sensor',
            unique_id: '$deviceid-status',
            name: 'Status',
            icon: 'mdi:information-outline',
            state_topic: '$this/status',
            device_class: 'enum',
            options: STATUS.options,
        }
        const cleaningMode = {
            platform: 'sensor',
            unique_id: '$deviceid-cleaning_mode',
            name: 'Cleaning mode',
            icon: 'mdi:fan',
            state_topic: '$this/cleaning_mode',
            device_class: 'enum',
            options: CLEANING_MODE.options,
        }
        const remainingTime = {
            platform: 'sensor',
            unique_id: '$deviceid-remaining_time',
            name: 'Estimated runtime remaining',
            state_topic: '$this/remaining_time',
            device_class: 'duration',
            unit_of_measurement: 'min',
        }
        const nozzle = {
            platform: 'sensor',
            unique_id: '$deviceid-nozzle',
            name: 'Nozzle',
            icon: 'mdi:broom',
            state_topic: '$this/nozzle',
            device_class: 'enum',
            options: NOZZLES.options,
        }
        const autoPause = {
            platform: 'binary_sensor',
            unique_id: '$deviceid-auto_stop_and_go_paused',
            name: 'Auto Stop & Go paused',
            state_topic: '$this/auto_stop_and_go_paused',
            icon: 'mdi:pause-circle-outline',
        }
        const subBattery = {
            platform: 'sensor',
            unique_id: '$deviceid-sub_battery',
            name: 'Sub battery',
            icon: 'mdi:battery-plus',
            state_topic: '$this/sub_battery',
            device_class: 'enum',
            options: SUB_BATTERY.options,
        }
        this.setConfig({
            ...AABBDevice.config(meta, { name: 'LG Stick Vacuum' }),
            components: {
                ...components,
                status,
                cleaning_mode: cleaningMode,
                remaining_time: remainingTime,
                nozzle,
                auto_stop_and_go_paused: autoPause,
                sub_battery: subBattery,
                battery,
                last_cleaning_duration: lastCleaningDuration,
                empty_dust: emptyDust,
            },
        })
    }

    processAABB(buf: Buffer) {
        this.processTelemetry(buf)
        this.processEnvelopedStatus(buf, STATUS_CLASS, CONFIG_RECORD_SIZE, (record) => {
            if (record.readUInt16BE(0) !== CONFIG_RECORD_BODY_SIZE) return
            this.publishProperty('status', STATUS.map(record[STATUS_OFFSET]))
            this.publishProperty('cleaning_mode', CLEANING_MODE.map(record[CLEANING_MODE_OFFSET]))
            this.publishProperty('auto_stop_and_go_paused', AUTO_PAUSE.map(record[AUTO_PAUSE_OFFSET]))
            this.publishProperty('sub_battery', SUB_BATTERY.map(record[SUB_BATTERY_OFFSET]))
            const minutes = record.readUInt16BE(REMAINING_TIME_OFFSET)
            this.publishProperty('remaining_time', minutes === REMAINING_TIME_UNAVAILABLE ? undefined : minutes)
            for (const [id, { offset, values }] of Object.entries(SETTINGS)) {
                this.publishProperty(id, values.map(record[offset]))
            }
        })
    }

    private processTelemetry(buf: Buffer) {
        const recordStart = 13
        if (buf.length < recordStart || buf[0] !== STATUS_CLASS || buf[1] !== 0x0a) return
        if (buf.readUInt16BE(2) !== buf.length + 4 || buf.readUInt16BE(9) !== 0x0103) return
        // The long-frame unframer leaves the first checksum byte at the end.
        const end = buf.length - 1
        const records: [number, Buffer][] = []
        let offset = 9
        for (let i = 0; i < buf[8]; i++) {
            if (offset + 4 > end) return
            const type = buf.readUInt16BE(offset)
            const size = buf.readUInt16BE(offset + 2)
            if (size === 0 || offset + 4 + size > end) return
            records.push([type, buf.subarray(offset + 4, offset + 4 + size)])
            offset += 4 + size
        }
        if (offset !== end) return
        for (const [type, record] of records) {
            if (type === 0x0103 && BATTERY_RECORD_SIZES.has(record.length)) {
                const value = record[BATTERY_PERCENT_OFFSET]
                if (value <= 100) this.publishProperty('battery', value)
                if (record.length === NOZZLE_RECORD_SIZE && record[NOZZLE_EVENT_OFFSET] === NOZZLE_RUN_ENDED)
                    this.publishProperty('nozzle', NOZZLES.map(record[NOZZLE_OFFSET]))
            }
            if (type === 0x0104 && record.length === CLEANING_RECORD_SIZE && record.readUInt16BE(0) === 0x0011) {
                this.publishProperty('last_cleaning_duration', record.readUInt16BE(CLEANING_SECONDS_OFFSET))
            }
        }
    }

    setProperty(prop: string, value: string) {
        if (prop === 'empty_dust') {
            if (value === 'PRESS') this.send(Buffer.from([0xf0, 0x24, 0x0a, 0x01, 0x02]))
            return
        }
        if (!Object.prototype.hasOwnProperty.call(SETTINGS, prop)) return
        const { command, values } = SETTINGS[prop as keyof typeof SETTINGS]
        const code = values.unmap(value)
        if (code !== undefined) this.send(Buffer.from([0xf0, 0x24, command, 0x01, code]))
    }
}
