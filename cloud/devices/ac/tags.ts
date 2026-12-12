// TLV ids of the ThinQ2 air conditioners, and the bits of their capability tags. The airState.* and
// support.* names in comments are the modelJSON's (modeljson/AC/); commonFunc, racModeExt, sacSubMode
// and bellSound are LG names that our modelJSONs lack.

// --- state ---

export const POWER = 0x1f7 // airState.operation
export const OP_MODE = 0x1f9 // airState.opMode, codes in OP_MODES (enums.ts)
export const WIND_STRENGTH = 0x1fa // airState.windStrength, codes in FAN_MODES (enums.ts)
export const TEMP_CURRENT = 0x1fd // airState.tempState.current, half-degrees
export const TEMP_TARGET = 0x1fe // airState.tempState.target, half-degrees
export const HUMIDITY = 0x336 // airState.humidity.current, %

export const SWING_V = 0x321 // airState.wDir.vStep
export const SWING_H = 0x322 // airState.wDir.hStep
// swing on/off, on units that keep the vane position apart (CST)
export const SWING_V_ON = 0x205
export const SWING_H_ON = 0x206
export const JET = 0x323 // airState.wMode.jet: 1 cool, 2 heat
export const AIRCLEAN = 0x20f // airState.wMode.airClean
// airState.powerSave.basic on most units; the power limit in percent with ACTIVE_ENERGY_CONTROL
export const ENERGY_SAVE = 0x20d
export const AUTODRY = 0x20e // auto dry: status, or the setting (0/255) with AIAUTODRY
export const AUTODRY_REMAIN = 0x225 // auto dry progress, %
export const AUTODRY_FAN = 0x1f2 // auto dry fan speed, codes as WIND_STRENGTH
export const LOW_HEATING = 0x22d // airState.wMode.lowHeating
export const AI_AIR = 0x23e
export const COMFORT_COOLING = 0x23f // CST; what it does is unknown
export const SOFT_AIR = 0x351 // bit SOFT_AIR_BIT
export const WINDOW_DETECTION = 0x3c9 // bit 0
export const BEEP = 0x3a0 // bellSound.control: 0 on, 1 muted
export const DISPLAY_LIGHT = 0x21f
export const GOODSLEEP = 0x12d
export const GOODSLEEP_OP = 0x12f
export const GOODSLEEP_TEMP = 0x133

export const SLEEP_TIMER = 0x21a // minutes
export const STOP_TIMER = 0x21b // minutes
export const START_TIMER = 0x21c // minutes

export const POWER_METER = 0x2b3 // W
export const ENERGY_ACCUM = 0x232 // Wh
export const ERROR_CODE = 0x221
// The cloud reports 0x355 as filterMngStates.useTime, but the ThinQ app shows it as the remaining time
// (and maxTime minus it as used), and it counts down on the units
export const FILTER_REMAINING = 0x355 // h
export const FILTER_LIFE = 0x356 // airState.filterMngStates.maxTime, h
export const IDU_THERMO_ON = 0x189 // the indoor unit is actively cooling/heating
export const IDU_RUNNING_ALT = 0x6c // as IDU_THERMO_ON, on units without it
export const CAPACITY = 0x32e // kBTU/h
export const EEV = 0x330 // EEV opening
export const FAN_RPM = 0x331 // current indoor fan speed / 10
export const PIPE_IN_TEMP = 0x2f9 // thermistor code, racPipeTemp
export const PIPE_OUT_TEMP = 0x2fa // thermistor code, racPipeTemp
export const ODU_HEX_TEMP = [0x7a, 0x32c] // thermistor code, racPipeTemp
export const ODU_AIR_TEMP = 0x332 // thermistor code, racAirTemp

export const QUERY = 0x1f5 // written: 1 = caps query, 2 = values query

// --- caps ---

export const CAPS_OP_MODES = 0x2c1 // support.airState.opMode: bit n = OP_MODE code n
export const CAPS_FAN_MODES = 0x2c2 // support.airState.windStrength: bit n = WIND_STRENGTH code n
export const CAPS_WMODE = 0x2ca // support.airState.wMode
export const CAPS_RAC_MODE = 0x2cc // support.racMode, on most units
export const CAPS_RAC_MODE_ALT = 0x2cb // support.racMode on the others (same bits), see ACCaps
export const CAPS_RAC_SUBMODE = 0x2cd // support.racSubMode
export const CAPS_RESERVE = 0x2d3 // support.reserve
export const CAPS_ACCUM_MODE = 0x2d5 // support.accumMode
export const CAPS_DISPLAY = 0x2d6
export const CAPS_EEPROM_CHECKSUM = 0x2da // present most caps replies seen so far
export const CAPS_FIRMWARE_VERSION = 0x2db // present most caps replies seen so far
export const CAPS_AIR_POLUTION = 0x2dd // support.airPolution
export const CAPS_COMMON_FUNC = 0x2f0 // commonFunc
export const CAPS_MFILTER = 0x2f1 // support.mFilter
export const CAPS_RAC_MODE_EXT = 0x34f // racModeExt
export const CAPS_RAC_MODE_EXT2 = 0x350
export const CAPS_SAC_SUBMODE = 0x374 // sacSubMode
export const CAPS_AUTODRY_FAN_MODES = 0x192 // bit n = AUTODRY_FAN code n

// Setpoint limits, half-degrees
export const CAPS_TEMP_MIN_COOL = 0x2e1
export const CAPS_TEMP_MAX_COOL = 0x2e2
export const CAPS_TEMP_MIN_HEAT = 0x2e3
export const CAPS_TEMP_MAX_HEAT = 0x2e4
export const CAPS_TEMP_MIN_2EB = 0x2eb // mode unknown
export const CAPS_TEMP_MAX_2EC = 0x2ec // mode unknown

// CAPS_RAC_MODE bits
export const RAC_MODE_AIRCLEAN = 0x1
export const RAC_MODE_ENERGY_SAVE = 0x2
export const RAC_MODE_AUTODRY = 0x4
export const RAC_MODE_LOW_HEATING = 0x200 // AC_MAIN_LH_TITLE_W

// CAPS_RAC_SUBMODE bits
export const RAC_SUBMODE_JET_COOL = 0x1
export const RAC_SUBMODE_JET_HEAT = 0x2
// vane positions (STEP_UP_DOWN / STEP_LEFT_RIGHT), on SWING_V / SWING_H
export const RAC_SUBMODE_STEP_V = 0x4
export const RAC_SUBMODE_STEP_H = 0x8
// swing on/off only (SWING_UP_DOWN / SWING_LEFT_RIGHT), e.g. portable units
export const RAC_SUBMODE_SWING_V = 0x10
export const RAC_SUBMODE_SWING_H = 0x20
// JET_INDI: wMode.jet HIMALAYAS_COOL (JET = 4), sold as "Viraat" in India
export const RAC_SUBMODE_JET_INDI = 0x800000

// CAPS_RESERVE bits
export const RESERVE_SLEEP_TIMER = 0x1
export const RESERVE_ONOFF_TIMER = 0x4
export const RESERVE_TIMEBS_ONOFF = 0x10
// unnamed in the modelJSON (@temp8); alone, it makes the ThinQ app offer a 12 h sleep timer, against
// 7 h for SLEEP_TIMER alone (tested with a simulated WIN_056905_WW)
export const RESERVE_SLEEP_TIMER_12H = 0x4000

// CAPS_ACCUM_MODE bits
export const ACCUM_ACCUMULATE_INDOOR = 0x1
export const ACCUM_MOMENTARY_INOUTDOOR = 0x2
export const ACCUM_MOMENTARY_OUTDOOR = 0x4

// CAPS_DISPLAY bits
export const DISPLAY_BRIGHTNESS_CONTROL = 0x2
export const DISPLAY_RAC_88_CONTROL = 0x8000

// CAPS_MFILTER bits: units with these report the filter as regular TLV values
export const MFILTER_1 = 0x1
export const MFILTER_200 = 0x200

// other caps bits
export const WMODE_AI_AIR = 0x30000 // cool | heat
// AC_AI_PLUS_CONVERTIBLE: AI_AIR's tag, offered by the ThinQ app together with the energy limits
export const WMODE_AI_PLUS_CONVERTIBLE = 0x4000
export const AIR_POLUTION_SENSOR_HUMID = 0x20 // SENSOR_HUMID_SUPPORT
export const COMMON_FUNC_GOODSLEEP = 0x8
export const RAC_MODE_EXT_ACTIVE_ENERGY_CONTROL = 0x400
export const RAC_MODE_EXT_WINDOW_DETECTION = 0x100000
export const RAC_MODE_EXT2_AIAUTODRY = 0x10
export const SAC_SUBMODE_SOUND_ON_OFF = 0x4

// SOFT_AIR bit (found with the remote; the other bits are kept)
export const SOFT_AIR_BIT = 0x10000
