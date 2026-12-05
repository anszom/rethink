// Diagnostic sensors, each created only if the unit reports its value: error code, capacity, EEV
// opening, pipe and outdoor unit temperatures, fan RPM.
import type ACDevice from '../ac_device'
import type { DeviceDiscovery } from '@/cloud/homeassistant'
import { racAirTemp, racPipeTemp } from '../ac_tables'
import { addOptionalSensorField, addOptionalSensorTempField } from '../tlv_entities'
import * as T from '../tags'

export function diagnostics(dev: ACDevice, config: DeviceDiscovery) {
    addOptionalSensorField(dev, config, T.ERROR_CODE, 'error', 'Error code', 'mdi:alert')
    addOptionalSensorField(
        dev,
        config,
        T.CAPACITY,
        'capacity',
        'Capacity nominal',
        undefined,
        {
            device_class: 'power',
            unit_of_measurement: 'kW',
            suggested_display_precision: 1,
        },
        (raw) => (raw !== 0 ? Math.round(raw * 0.293 * 10) / 10 : undefined),
    ) // raw is in kBTU / hour

    /*
     * Whether the IDU will report its EEV opening correctly during its
     * active operation is highly inconsistent between IDUs.
     * For example, from two Standard2 IDUs with 0x690409 software version
     * connected to common ODU one IDU works as expected while the other
     * one reports the EEV opening value of the other Standard2 IDU (?).
     * This may be an ODU firmware bug. On the other hand, another Deluxe
     * IDU connected to the same ODU always reports correct EEV values.
     * None of tested IDUs seem to usually notify by itself when this value changes.
     */
    addOptionalSensorField(dev, config, T.EEV, 'eev', 'EEV opening', 'mdi:valve', {
        state_class: 'measurement',
        suggested_display_precision: 0,
    })

    /*
     * IDUs send notifications about the updates of the temperatures below
     * at their own pace, sometimes in clusters with other attributes.
     * Deluxe IDUs send notifications noticeably more often than Standard2 IDUs.
     *
     * Pipe temps are sometimes reported as 0 (-100 C) for a moment after a shutdown.
     * Make sure to filter out such updates.
     */
    addOptionalSensorTempField(
        dev,
        config,
        T.PIPE_IN_TEMP,
        'pipeintemp',
        'Pipe liquid temperature',
        'mdi:pipe',
        (raw) => racPipeTemp[255 - raw],
    )
    addOptionalSensorTempField(
        dev,
        config,
        T.PIPE_OUT_TEMP,
        'pipeouttemp',
        'Pipe gas temperature',
        'mdi:pipe',
        (raw) => racPipeTemp[255 - raw],
    )

    addOptionalSensorTempField(
        dev,
        config,
        T.ODU_HEX_TEMP,
        'oduhextemp',
        'ODU HEX temperature', // "HEX" = "heat exchanger"
        'mdi:heating-coil',
        (raw) => racPipeTemp[255 - raw],
    )
    addOptionalSensorTempField(
        dev,
        config,
        T.ODU_AIR_TEMP,
        'oduairtemp',
        'ODU air temperature',
        'mdi:thermometer-lines',
        (raw) => racAirTemp[255 - raw],
    )

    /*
     * [ 0x22a, 0x32f ] - ODU compressor Hz
     * Standard2 IDUs even notify about the former
     * tag changes.
     *
     * But the value seems to be capped at 15 Hz
     * regardless of the actual compressor speed,
     * which makes it of limited usability.
     */

    // 0x2fb is the target fan RPM, while this is the current RPM
    addOptionalSensorField(
        dev,
        config,
        T.FAN_RPM,
        'fanrpm',
        'Fan RPM',
        'mdi:fan',
        {
            state_class: 'measurement',
            unit_of_measurement: 'rpm',
            suggested_display_precision: 0,
        },
        (raw) => raw * 10,
    )
}
