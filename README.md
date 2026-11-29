# rethink

The goal of this project is to de-cloud LG ThinQ-branded appliances, meaning to communicate with them without using the official LG app and cloud service.
The project is developed by reverse engineering various components of the ThinQ ecosystem.

## Status

A working version of `rethink-cloud` is now available. This is a service which emulates the cloud part of ThinQ and translates the protocol to
HomeAssistant-compatible MQTT.

An optional "bridge" mode is also supported, in which the messages are forwarded to the actual LG ThinQ cloud. This can be used as a reverse-engineering
aid, or simply to allow the user to still use the original LG app alongside HomeAssistant.

## Supported appliances

The following appliances are currently supported in rethink. The first column is the model name as reported by the appliance over ThinQ,
the second one is the model it is sold as.

#### Air conditioners

| ThinQ model                  | Appliance                                | Support                                                                                                             |
| ---------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| RAC_056905_WW, RAC_0B0001_WW | LG DualCool family wall-mounted IDUs     | 💎 high level of support. What's missing are mostly some features of higher-end models and more diagnostic coverage |
| WIN_056905_WW                | LW1822HRSM, Smart Window Air Conditioner | 👍 mostly working                                                                                                   |
| POT_056905_WW                | LP1022FVSM, Portable Air Conditioner     | 👍 mostly working                                                                                                   |
| RAC_056905_WW (ThinQ1)       | WH09SKN-18, DualCool IDU (QCA4002)       | 👍 mostly working                                                                                                   |

#### Fridges

| ThinQ model     | Appliance                                                                              | Support                                                                                     |
| --------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 2REF11EIDA\_\_4 | LF28H8330S, Standard-Depth 4-Door French Door Refrigerator                             | 🫤 preliminary support                                                                      |
| 2REF11EIDG\_\_4 | LRFXC2606S / LRFXS3106S, 3-Door French Door Refrigerator                               | 👍 setpoints, Ice Plus, Sabbath, Smart Learner, filters, water use                          |
| 2RES1VE61NFA2   | GSJV70PZTE, Side by Side Refrigerator                                                  | 🫤 preliminary support                                                                      |
| 2REB1GLVB1\_\_2 | GSB470BASZ, American Style Side by Side Refrigerator                                   | 🫤 preliminary support                                                                      |
| 2REBGLUB_2P\_\_ | GBBSJ2CCEP, Bottom Freezer Refrigerator                                                | 👍 setpoints, modes, door usage, energy                                                     |
| 2RES1VE600FWC   | GA-B509CMUM                                                                            | 🫤 preliminary support                                                                      |
| 2RES1VE61NFWA   | GSX961MCCZ, InstaView Door-in-Door Side by Side Refrigerator                           | 🫤 preliminary support                                                                      |
| 2REF11EBIVPC4   | (model name unknown)                                                                   | 🫤 preliminary support: fridge/freezer temperature, door open, express freeze, Shabbat mode |
| 2REFT1DIC4P_U   | GF-V700BSLC, InstaView Craft Ice French Door Refrigerator                              | 🫤 preliminary support                                                                      |
| 2REFTBDII4P_U   | GF-L500MBL                                                                             | 🫤 preliminary support                                                                      |
| 2REF11EII\_\_M2 | LMXS28626S, 4-Door French Door Refrigerator                                            | 🫤 preliminary support                                                                      |
| 2REF12EICDA_2   | LRMXS3006S.ASTCNA0 Smart French Door Refrigerator with Craft Ice & Full-Convert Drawer | 👍 fridge/freezer temperature, ice plus, sabbath, door open, craft ice                      |

#### Washing machines

| ThinQ model                                      | Appliance                                        | Support                      |
| ------------------------------------------------ | ------------------------------------------------ | ---------------------------- |
| WTDN3 (ThinQ1)                                   | F2J7HG1W, Washing Machine                        | 👍 mostly working            |
| Y_V8_Y\_\_\_W.B32QEUK                            | FSR7A04PG, Front-Loading Washing Machine         | 👍 mostly working            |
| Y_V8_Y\_\_\_W.B_2QEUK                            | F2WR709S2W, Front-Loading Washing Machine        | 🫤 preliminary support       |
| F_V7_Y\_\_\_W.B_2QEUK                            | F4WV508S2E, Front-Loading Washing Machine        | 🫤 preliminary support       |
| F_V8_Y\_\_\_W.B_2QEUK                            | F4WV709P1E, Front-Loading Washing Machine        | 🫤 preliminary support       |
| F_V3_Y\_\_\_W.B_2QEUK                            | F82AV35WHS, Front-Loading Washing Machine        | 👍 mostly working            |
| F_V\_\_Y\_\_\_W.B_2QEUK                          | TW4V9RW9W                                        | 🫤 preliminary support       |
| F_V\_\_Y\_\_\_W.B\_\_QEUK                        | WV9-1609B, Front-Load Washing Machine            | 🫤 preliminary support       |
| F_VB_Y\_\_\_W.B_2QEUK                            | F4WV710ATR, Front-Loading Washing Machine        | 🫤 preliminary support       |
| F_C\_\_Y\_\_\_W.A\_\_QEUK                        | F4WV709P1, Front-Loading Washing Machine         | 👍 mostly working            |
| F_V7_Y\_\_\_W.B\_\_QEUK                          | F2V5PS0W, Front-Load Washing Machine             | 👍 mostly working            |
| VCDWL2QEUK                                       | F4X7511TWS, Front-Load Washing Machine           | 👍 mostly working            |
| G2V7_Y\_\_\_W.B_2QEUK                            | F2NX50S9TKC, Front-Load Washing Machine          | 👍 mostly working            |
| Y_VB_Y\_\_\_W.B32QEUK                            | F14R76BSTA and F4W1175YW Washing Machines        | 👍 mostly working            |
| T1789EFH_F                                       | WT7300CW, Top-Load Washing Machine               | 👍 mostly working            |
| TLVE5BB                                          | WT21BWV6, Top-Load Washing Machine               | 🫤 preliminary, read-only    |
| F3L2CYU\_\_                                      | WM3900HBA, Front-Load Washing Machine            | 👍 mostly working            |
| F3P2CYVAT\_\_                                    | WM3600HWA Front-Load Washing Machine             | 🫤 preliminary support       |
| F3P2CYUBE\_\_                                    | WM4000HWA, Front-Load Washing Machine            | 👍 full local control        |
| F3P2CYUBW\_\_                                    | WM3850HVA, Front-Load Washing Machine            | 👍 full local control        |
| F3L7CYK5W_US_WIFI                                | (model name unknown), Front-Load Washing Machine | 👍 mostly working            |
| F3P3CYK2\_                                       | WM4200HBA, Front-Load Washing Machine            | 👍 mostly working            |
| F_V\_\_F\_\_\_W.B_1QEUK, F_VA_F\_\_\_W.B\_\_QEUK | FV1413H2B / FV1413H2BA, Washing Machine          | 👍 mostly working            |
| F_V\_\_F\_\_\_W.B\_\_QEUK                        | CV9011EC4, Smart Washer/Dryer 11 kg              | 🫤 preliminary support       |
| FAFXU25006                                       | WM5800HVA, Front-Load Washing Machine            | 👍 mostly working, read-only |
| F_VB_F\_\_\_W.B_2QEUK                            | CV74J7S2QA, Washer/Dryer Combo                   | 👍 mostly working            |
| Y_V8_F\_\_\_W.B_2QEUK                            | W4WR70E61, Washer/Dryer Combo                    | 👍 mostly working            |
| WTWN3 (ThinQ1)                                   | F4J7TN1W Washing Machine                         | 🫤 preliminary support       |
| WTWN3H (ThinQ1)                                  | F4J7VY2WD Washing Machine                        | 🫤 preliminary support       |

#### Dryers

| ThinQ model          | Appliance                            | Support                      |
| -------------------- | ------------------------------------ | ---------------------------- |
| RV13U6AM8W_D_US_WIFI | DLE7300WE, Electric Dryer            | 🫤 preliminary support       |
| RV13B6BSD_D_US_WIFI  | DLEX3900B, Electric Dryer            | 👍 mostly working            |
| RV13B6ES_D_US_WIFI   | (model name unknown), Electric Dryer | 👍 mostly working            |
| RV13D4ASJW_D_US      | DLEX4000W, Electric Dryer            | 👍 full local control        |
| RV13D5JSD_D_US       | DLEX4200B, Electric Dryer            | 👍 mostly working, read-only |
| BDH_D30007_US        | DLHC5502V, Heat-Pump Dryer           | 👍 mostly working, read-only |
| RC90U2_WW            | RC9DN9029 Heat Pump Dryer            | 🫤 preliminary support       |
| RC90V9_WW            | RC91V9EV2Q, Heat Pump Dryer          | 🫤 preliminary support       |
| RC90V9_AUS           | DVH9-09B, Heat Pump Dryer            | 🫤 preliminary support       |
| RH90V9_WW            | RC10V9AV2W, Heat Pump Dryer          | 🫤 preliminary support       |

#### WashTowers (combined washer+dryer)

| ThinQ model       | Appliance             | Support           |
| ----------------- | --------------------- | ----------------- |
| WTL_FXU_BDV_NA_01 | WKEX200HBA, WashTower | 👍 mostly working |

#### Dishwashers

| ThinQ model | Appliance                                         | Support                           |
| ----------- | ------------------------------------------------- | --------------------------------- |
| H11         | DUE2BG.AKOR Dishwasher                            | 👍 mostly working                 |
| N17         | LDNPQ445S                                         | 👍 mostly working                 |
| N02         | LDPH7972S                                         | 🫤 preliminary support            |
| D0211       | DB365TXS / DBC435TSL.AASQEIS, Built-in Dishwasher | 🫤 preliminary support, read-only |
| D2211       | XD3A25MB, Dishwasher                              | 🫤 preliminary support, read-only |
| D30         | LDT54788D                                         | 👍 mostly working, read-only      |

#### Dehumidifiers

| ThinQ model    | Appliance                     | Support           |
| -------------- | ----------------------------- | ----------------- |
| DHUM_056905_WW | MD19GQGE0, Smart Dehumidifier | 👍 mostly working |

#### Range hoods

| ThinQ model | Appliance                                      | Support    |
| ----------- | ---------------------------------------------- | ---------- |
| STUDIO_HOOD | HCED3015D, probably works with multiple models | 👍 working |

#### Ovens and ranges

| ThinQ model | Appliance                               | Support                                                                    |
| ----------- | --------------------------------------- | -------------------------------------------------------------------------- |
| WLREL6323S  | LREL6323S, Electric Range               | 🫤 preliminary read-only oven and cooktop support                          |
| WLSI_633\_  | LSIS6338FE, Slide-In Induction Range    | 👍 mostly working, read-only                                               |
| WFV474PGV   | (model name unknown), Double Oven/Range | 🫤 preliminary status, timer, cancel, and constrained remote-start support |

#### Microwave ovens

| ThinQ model | Appliance                                             | Support                                           |
| ----------- | ----------------------------------------------------- | ------------------------------------------------- |
| WMVEM1825   | MVEM1825D/F, Smart Over-the-Range Microwave           | 👍 mostly working                                 |
| WMVEL2137   | MVEL2033F, Over-the-Range Microwave                   | 👍 mostly working, with vent fan and lamp control |
| WMHES1738   | MHES1738F, Over-the-Range Microwave                   | 👍 mostly working, with vent fan and lamp control |
| WMVEF1337F  | MVEF1337F, Smart Low Profile Over-the-Range Microwave | 👍 mostly working, with vent fan and lamp control |

#### Stylers

| ThinQ model     | Appliance | Support           |
| --------------- | --------- | ----------------- |
| ST_B_E4H01Y_APL | S5BBP     | 👍 mostly working |
| S5MPC           | S5MPC     | 👍 mostly working |

#### Water purifiers

| ThinQ model     | Appliance               | Support                |
| --------------- | ----------------------- | ---------------------- |
| 1WPD6CMIDR\_\_3 | WD722RH, Water Purifier | 🫤 preliminary support |

### Water heaters

| ThinQ model   | Appliance        | Support    |
| ------------- | ---------------- | ---------- |
| WHT_056905_WW | WH27S, APHWC801M | 👍 working |

The supported appliances can be used "out of the box" with HomeAssistant or another compatible MQTT consumer.  
Appliances not listed above can still be used with the bridge mode, but they will not be translated to MQTT. Contributions are welcome!

Most of the findings from the reverse engineering process are available on the [project wiki](https://github.com/anszom/rethink/wiki) as well.

## Installation

See the [instructions](https://github.com/anszom/rethink/wiki/Installing-rethink‐cloud).

See also the [Home Assistant App](https://github.com/anszom/rethink-ha/tree/master/rethink).

[![Open your Home Assistant instance and show the add app repository dialog with the repository URL pre-filled.](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fanszom%2Frethink-ha)

## Management

A simple web interface is available on a user-defined port (default: 44401). The interface supports:

- listing the devices connected to rethink
- monitoring their communications (with packet injection)
- configuring the bridge mode

## Code

The following code is currently available:

- [rethink-setup](rethink-setup.ts) - a simple tool to perform the "initial setup" from a Wi-Fi connected PC, without using the official LG app
- [rethink-cloud](rethink-cloud.ts) - a server that replaces LG's cloud service. It's meant to be installed on your local network and hosts its own simplistic MQTT broker.

Miscelanneous utilities:

- [packet-parser](tools/packet-parser.ts) - an utility to interpret TLV-formatted packets received from the appliance via MQTT. It connects to rethink-cloud
- [packet-sender](tools/packet-sender.ts) - an utility to create TLV-formatted packets & send them via MQTT to the appliance. It connects to rethink-cloud
- [appliance simulator](tools/appliance-simulator) - a program which allows the Wi-Fi module to be operated without connection to an appliance. It simulates a minimum set of UART responses to activate the Wi-Fi module.
- [lgcloud-monitor](tools/lgcloud-monitor.ts) - connects to the official LG cloud just like the official app would and displays real-time notifications about your devices straight from the MQTT feed. Useful for understanding how the LG cloud processes device updates.
- [rethink-capture](tools/rethink-capture.ts) - records a device's live wire traffic (and optionally the time-aligned LG cloud notifications) to a JSONL capture file, with inline annotations, for offline reverse-engineering in an LLM-friendly format.
- [mcp-server](tools/mcp-server.ts) - an [MCP](https://modelcontextprotocol.io) server that exposes the reverse-engineering toolkit (decode/encode packets, enumerate devices, capture device & cloud traffic, inject and probe packets) to an LLM agent.

## Notice

LG ThinQ is likely a registered trademark, or whatever, I don't care. The name is used here for identification purposes only. I'm not in any way affiliated with LG.

## Warning

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

This means that if your device breaks, you get to fix it yourself or keep both pieces.
