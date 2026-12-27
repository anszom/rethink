import POT_056905_WW from './devices/POT_056905_WW'
import WTDN3 from './devices/WTDN3'
import H11 from './devices/H11'
import N17 from './devices/N17'
import N02 from './devices/N02'
import D30 from './devices/D30'
import WTWN3 from './devices/WTWN3'
import RAC_056905_WW from './devices/RAC_056905_WW'
import DUCT_626301_WW from './devices/DUCT_626301_WW'
import RAC_056905_WW_T1 from './devices/RAC_056905_WW_T1'
import CST_570004_WW from './devices/CST_570004_WW'
import WIN_056905_WW from './devices/WIN_056905_WW'
import Dev_2REF11EIDA__4 from './devices/2REF11EIDA__4'
import Dev_2REF11EIDG__4 from './devices/2REF11EIDG__4'
import Dev_2REF11EBIVPC4 from './devices/2REF11EBIVPC4'
import Dev_2REFTBDII4P_U from './devices/2REFTBDII4P_U'
import Dev_2REF11EII__M2 from './devices/2REF11EII__M2'
import Dev_2REF12EII_P_2 from './devices/2REF12EII_P_2'
import Dev_2RES1VE61NFA2 from './devices/2RES1VE61NFA2'
import Dev_2RES1VE61PFA2 from './devices/2RES1VE61PFA2'
import Dev_2REB1GLVB1__2 from './devices/2REB1GLVB1__2'
import Dev_2REBGLUB_2P__ from './devices/2REBGLUB_2P__'
import Dev_2RES1VE600FWC from './devices/2RES1VE600FWC'
import Dev_2RES1VE61NFWA from './devices/2RES1VE61NFWA'
import STUDIO_HOOD from './devices/STUDIO_HOOD'
import WMVEM1825 from './devices/WMVEM1825'
import WMHES1738 from './devices/WMHES1738'
import WMVEL2137 from './devices/WMVEL2137'
import WMVEF1337F from './devices/WMVEF1337F'
import WLSI_633_ from './devices/WLSI_633_'
import Dev_2REFT1DIC4P_U from './devices/2REFT1DIC4P_U'
import Y_V8_Y___W_B32QEUK from './devices/Y_V8_Y___W.B32QEUK'
import Y_V8_Y___W_B_2QEUK from './devices/Y_V8_Y___W.B_2QEUK'
import Y_VB_Y___W_B32QEUK from './devices/Y_VB_Y___W.B32QEUK'
import F_V8_Y___W_B_2QEUK from './devices/F_V8_Y___W.B_2QEUK'
import Y_V8_F___W_B_2QEUK from './devices/Y_V8_F___W.B_2QEUK'
import F_V__F___W_B_1QEUK from './devices/F_V__F___W.B_1QEUK'
import F_V__F___W_B__QEUK from './devices/F_V__F___W.B__QEUK'
import F_C__Y___W_A__QEUK from './devices/F_C__Y___W.A__QEUK'
import F_VB_F___W_B_2QEUK from './devices/F_VB_F___W.B_2QEUK'
import F_VB_Y___W_B_2QEUK from './devices/F_VB_Y___W.B_2QEUK'
import VCDWL2QEUK from './devices/VCDWL2QEUK'
import G2V7_Y___W_B_2QEUK from './devices/G2V7_Y___W.B_2QEUK'
import T1789EFH_F from './devices/T1789EFH_F'
import RV13U6AM8W_D_US_WIFI from './devices/RV13U6AM8W_D_US_WIFI'
import F3L2CYU__ from './devices/F3L2CYU__'
import F3P2CYUBE__ from './devices/F3P2CYUBE__'
import F3L7CYK5W_US_WIFI from './devices/F3L7CYK5W_US_WIFI'
import F3P2CYVAT__ from './devices/F3P2CYVAT__'
import F3P3CYK2_ from './devices/F3P3CYK2_'
import RV13B6BSD_D_US_WIFI from './devices/RV13B6BSD_D_US_WIFI'
import RV13B6ES_D_US_WIFI from './devices/RV13B6ES_D_US_WIFI'
import RV13D4ASJW_D_US from './devices/RV13D4ASJW_D_US'
import RC90U2_WW from './devices/RC90U2_WW'
import RH90V9_WW from './devices/RH90V9_WW'
import RV13D5JSD_D_US from './devices/RV13D5JSD_D_US'
import WTL_FXU_BDV_NA_01 from './devices/WTL_FXU_BDV_NA_01'
import FAFXU25006 from './devices/FAFXU25006'
import TLVE5BB from './devices/TLVE5BB'
import BDH_D30007_US from './devices/BDH_D30007_US'
import DHUM_056905_WW from './devices/DHUM_056905_WW'
import WHT_056905_WW from './devices/WHT_056905_WW'
import ST_B_E4H01Y_APL from './devices/ST_B_E4H01Y_APL'
import S5MPC from './devices/S5MPC'
import Dev_1WPD6CMIDR__3 from './devices/1WPD6CMIDR__3'
import WFV474PGV from './devices/WFV474PGV'
import WLREL6323S from './devices/WLREL6323S'
import D0211 from './devices/D0211'
import D2201 from './devices/D2201'
import { Device as T1Device } from './thinq1/device'
import { Device as T2Device } from './thinq2/device'
import { type Connection } from './homeassistant'
import HADevice from './devices/base'
import { type Metadata } from './thinq'
import { AnyDevice } from './devmgr'

type T1Factory = new (HA: Connection, thinq: T1Device, metadata: Metadata) => HADevice
type T2Factory = new (HA: Connection, thinq: T2Device, metadata: Metadata) => HADevice

const t1deviceTypes: Record<string, T1Factory> = {
    WTDN3,
    RAC_056905_WW: RAC_056905_WW_T1, // QCA4002 module, 2.6.7_RTOS_3K firmware: same model id as the TLV variant, but registers over ThinQ1 (issue #70)
    WTWN3, // LG F4J7TN1W front-load washer (ThinQ1, QCA4002 module)
    WTWN3H: WTWN3, // LG F4J7VY2WD front-load washer, sibling of the F4J7TN1W above: same QCA4002 module and QC_Modem_1.2.80 firmware
}

const t2deviceTypes: Record<string, T2Factory> = {
    POT_056905_WW,
    RAC_056905_WW,
    DUCT_626301_WW,
    WIN_056905_WW,
    CST_570004_WW,
    H11,
    D30,
    '2REF11EIDA__4': Dev_2REF11EIDA__4,
    '2REF11EIDG__4': Dev_2REF11EIDG__4,
    '2REF11EBIVPC4': Dev_2REF11EBIVPC4,
    '2REFTBDII4P_U': Dev_2REFTBDII4P_U,
    '2REF11EII__M2': Dev_2REF11EII__M2,
    '2REF12EII_P_2': Dev_2REF12EII_P_2, // LG GF-L570PL (AU) / GML844PZKZ (EU) French door refrigerator
    '2RES1VE61NFA2': Dev_2RES1VE61NFA2,
    '2RES1VE61PFA2': Dev_2RES1VE61PFA2,
    '2REB1GLVB1__2': Dev_2REB1GLVB1__2,
    '2REBGLUB_2P__': Dev_2REBGLUB_2P__, // LG GBBSJ2CCEP bottom-freezer (EU), BK7234 modem
    '2RES1VE600FWC': Dev_2RES1VE600FWC,
    '2RES1VE61NFWA': Dev_2RES1VE61NFWA,
    '2REFT1DIC4P_U': Dev_2REFT1DIC4P_U,
    STUDIO_HOOD,
    WMVEM1825,
    WMHES1738,
    WMVEL2137,
    WMVEF1337F, // LG over-the-range microwave/hood: WMVEL2137's protocol with 53-byte status records
    WLSI_633_,
    N17, // LG LDNPQ445S dishwasher (BK7234 platform, reports the board id "N17")
    N02, // LG dishwasher (deviceType 204), same 0x32/EB/EC family as N17 with a richer settings screen
    'Y_V8_Y___W.B32QEUK': Y_V8_Y___W_B32QEUK,
    'Y_V8_Y___W.B_2QEUK': Y_V8_Y___W_B_2QEUK, // LG F2WR709S2W
    'F_V8_Y___W.B_2QEUK': F_V8_Y___W_B_2QEUK,
    'Y_V8_F___W.B_2QEUK': Y_V8_F___W_B_2QEUK,
    VCDWL2QEUK, // LG F4X7511TWS front-load washer (matched on modelId VCDWL2QEUK)
    'G2V7_Y___W.B_2QEUK': G2V7_Y___W_B_2QEUK, // LG F2NX50S9TKC slim front-load washer, VCDWL2QEUK's record in the 0x20 envelope
    'F_V__F___W.B_1QEUK': F_V__F___W_B_1QEUK,
    'F_C__Y___W.A__QEUK': F_C__Y___W_A__QEUK,
    'F_VB_F___W.B_2QEUK': F_VB_F___W_B_2QEUK, // LG CV74J7S2QA washer/dryer combo
    'F_VB_Y___W.B_2QEUK': F_VB_Y___W_B_2QEUK, // LG F4WV710ATR front-load washer (Vivace V750 10.5kg), same layout as F_V8_Y plus detergent/softener dosing
    'Y_VB_Y___W.B32QEUK': Y_VB_Y___W_B32QEUK, // LG F14R76BSTA front-loading washer
    T1789EFH_F, // LG WT7300CW top-loading washer
    RV13U6AM8W_D_US_WIFI, // LG DLE7300WE dryer
    F3P2CYVAT__, // WM3600HWA front-load washer
    F3L2CYU__, // LG front-load washer
    F3P2CYUBE__, // LG WM4000HWA front-load washer — same AABB family as F3L2CYU__, longer (44-byte) record
    F3L7CYK5W_US_WIFI, // LG front-load washer, same record layout as F3L2CYU__ but a different course table and two extra option bits
    F3P3CYK2_, // LG WM4200HBA front-load washer, 44-byte AABB records
    RV13B6BSD_D_US_WIFI, // LG electric dryer
    RV13B6ES_D_US_WIFI, // LG electric dryer, same frame layout as RV13B6BSD but Wrinkle Care sits in a different bitfield
    RV13D4ASJW_D_US, // LG DLEX4000W electric dryer, RV13B6ES's record layout with its own course/option set and remote control
    RV13D5JSD_D_US, // LG DLEX4200B electric dryer
    WTL_FXU_BDV_NA_01, // LG WashTower
    FAFXU25006, // LG WM5800HVA front-load washer, long 0xFF-escaped AABB framing with 72-byte records
    TLVE5BB, // LG WT21BWV6 top-load washer, long 0xFF-escaped AABB framing with 50-byte records
    BDH_D30007_US, // LG DLHC5502V heat-pump dryer, long 0xFF-escaped AABB framing with 42-byte records
    DHUM_056905_WW,
    WHT_056905_WW,
    ST_B_E4H01Y_APL,
    S5MPC,
    '1WPD6CMIDR__3': Dev_1WPD6CMIDR__3, // LG WD722RH water purifier
    WFV474PGV, // LG double oven/range
    WLREL6323S, // LG LREL6323S single-oven electric range
    D0211, // LG ThinQ dishwasher (deviceType 204), DB365TXS / DBC435TSL.AASQEIS
    RC90U2_WW, // LG RC9DN9029 heat pump dryer (EU), same AABB dialect as the two dryers above but with the 25-byte EU record layout

    // aliases:
    RAC_0B0001_WW: RAC_056905_WW, // a different European variant (deviceType 401, RTK_RTL8720cm), same TLV handler
    CST_170004_WW: CST_570004_WW, // ceiling cassette, same modelJSON as CST_570004_WW
    'F_V7_Y___W.B_2QEUK': F_V8_Y___W_B_2QEUK, // NOTE: we reuse F_V8_Y___W_B_2QEUK as the models appear to be compatible
    'F_V7_Y___W.B__QEUK': F_V8_Y___W_B_2QEUK, // LG F2V5PS0W front-load washer - confirmed working, status/course/spin/temp/energy/remaining_time all decode correctly against a real unit
    'F_V7_Y___W.A__QEUK': F_C__Y___W_A__QEUK, // LG WV5-1275W
    'F_V__Y___W.B_2QEUK': F_V8_Y___W_B_2QEUK, // NOTE: we reuse F_V8_Y___W_B_2QEUK as the models appear to be compatible
    'F_V__Y___W.B__QEUK': F_V8_Y___W_B_2QEUK, // LG WV9-1609B front-load washer (AU), status/course/temp/spin/times/cycles/locks checked against bridged LG cloud state and the panel
    'F_V3_Y___W.B_2QEUK': F_V8_Y___W_B_2QEUK, // LG F82AV35WHS front-load washer (EU), status/course/spin/temp/energy/remaining_time all decode correctly against a real unit
    'F_VA_F___W.B__QEUK': F_V__F___W_B_1QEUK, // FV1413H2BA front-load washer SoftAP model (deviceType 201)
    'F_V__F___W.B__QEUK': F_V__F___W_B__QEUK, // LG CV9011EC4 washer/dryer
    RC90V9_WW: RC90U2_WW, // LG RC91V9EV2Q heat pump dryer, same records
    D2211: D0211, // LG XD3A25MB dishwasher (deviceType 204), same 0x18-byte records, checked against bridged LG cloud state
    D2201, // LG XD3A15MB dishwasher (deviceType 204): D0211 records plus the Settings screen
    RC90V9_AUS: RC90U2_WW, // LG DVH9-09B heat pump dryer (AU), same records, checked against bridged LG cloud state
    RH90V9_WW, // LG RC10V9AV2W heat pump dryer, RC90U2_WW's records with two more courses
    F3P2CYUBW__: F3P2CYUBE__, // LG WM3850HVA front-load washer, same 44-byte record, no TurboWash; checked against the panel
}

// A ThinQ2 module often opens a new MQTT session before the old TCP socket has closed.
// Publishing availability=offline on the dying socket makes Home Assistant flip
// on/unavailable at the same timestamp (WV5-1275W: 0xEB then 0xBD every couple of minutes).
export const AVAILABILITY_GRACE_MS = 5000

class Bridge {
    haDevices = new Map<string, HADevice>()
    private offlineTimers = new Map<string, ReturnType<typeof setTimeout>>()

    constructor(readonly HA: Connection) {
        HA.on('discovery', () => {
            this.haDevices.forEach((ha) => ha.publishConfig())
        })
        HA.on('setProperty', (id: string, prop: string, value: string) => {
            const ha = this.haDevices.get(id)
            if (ha) ha.setProperty(prop, value)
        })
    }

    private cancelOffline(id: string) {
        const timer = this.offlineTimers.get(id)
        if (!timer) return
        clearTimeout(timer)
        this.offlineTimers.delete(id)
    }

    newDevice(thinqdev: AnyDevice) {
        const meta = thinqdev.meta
        this.cancelOffline(thinqdev.id)
        // Replacing an existing handler: do not publish offline, the new session is already here.
        this.haDevices.delete(thinqdev.id)

        let hadevice: HADevice | undefined

        if (thinqdev.platform === 'thinq1') {
            const devclass = t1deviceTypes[meta.modelId]
            if (devclass) hadevice = new devclass(this.HA, thinqdev, meta)
        } else if (thinqdev.platform === 'thinq2') {
            const devclass = t2deviceTypes[meta.modelId]
            if (devclass) hadevice = new devclass(this.HA, thinqdev, meta)
        }

        if (!hadevice) {
            console.warn(`${thinqdev.platform} device type ${meta.modelId} unknown`)
            return
        }

        this.haDevices.set(thinqdev.id, hadevice)

        // NOTE: we don't unset this when dropping the device, we assume that the device will never be used
        // outside of the bridge or outlive it.
        thinqdev.managed = true
        thinqdev.on('close', () => this.dropDevice(hadevice))

        // hadevice.publishConfig() not needed anymore, will usually happen in the devclass constructor - or later
        hadevice.start()
    }

    dropDevice(ha: HADevice) {
        if (this.haDevices.get(ha.id) !== ha) return
        this.haDevices.delete(ha.id)
        this.cancelOffline(ha.id)
        this.offlineTimers.set(
            ha.id,
            setTimeout(() => {
                this.offlineTimers.delete(ha.id)
                if (!this.haDevices.has(ha.id)) ha.drop()
            }, AVAILABILITY_GRACE_MS),
        )
    }
}

export default Bridge
