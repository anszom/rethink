import * as tls from 'node:tls'
import { constants as cryptoConstants } from 'node:crypto'
import * as whisen from './util/whisen'
import jsonSplitter from './util/json_splitter'
import * as mtosp from './util/mtosp'

const usage = `Usage:
	tsx rethink-setup.ts [--security <mode>] [--cipher <cipher>] hostname wifi_ssid [wifi_password]

	hostname is usually 192.168.120.254, or 192.168.1.1 for appliances whose SoftAP hands out 192.168.1.x addresses
	--security  ThinQ2 Wi-Fi mode: WPA2_PSK (default), WPA3_SAE, WPA_PSK, OPEN, or WEP
	--cipher    ThinQ2 cipher: AES (default for WPA2_PSK and WPA3_SAE), TKIP, TKIP_AES, NONE, or WEP
	Options must come before hostname. With either option, only the ThinQ2 protocol is used.
	An omitted wifi_password means an empty one, which is only accepted for an open network.
`

function usageError(message?: string): never {
    if (message) console.error(message)
    console.error(usage)
    process.exit(1)
}

// Options are only recognised before the hostname, so the SSID and password may start with a dash.
function parseSetupArgs(args: string[]) {
    const values: { security?: string; cipher?: string } = {}
    let i = 0
    for (; i < args.length && args[i].startsWith('-'); i++) {
        const arg = args[i]
        if (arg === '-h' || arg === '--help') {
            console.log(usage)
            process.exit()
        }
        const match = /^--(security|cipher)(?:=(.*))?$/.exec(arg)
        if (!match) usageError(`Unknown option: ${arg}`)
        const value = match[2] ?? args[++i]
        if (value === undefined) usageError(`Missing value for --${match[1]}`)
        values[match[1] as 'security' | 'cipher'] = value
    }
    return { values, positionals: args.slice(i) }
}

if (process.argv.length === 2) {
    console.log(usage)
    process.exit()
}
const { values, positionals } = parseSetupArgs(process.argv.slice(2))
if (positionals.length !== 2 && positionals.length !== 3) usageError()

const [host, wifiname, wifipass = ''] = positionals
const thinQ2Only = values.security !== undefined || values.cipher !== undefined

// The first cipher for each security mode is used when --cipher is omitted.
const ciphersBySecurity = new Map([
    ['WPA2_PSK', ['AES', 'TKIP', 'TKIP_AES']],
    ['WPA3_SAE', ['AES']],
    ['WPA_PSK', ['TKIP_AES', 'AES', 'TKIP']],
    ['OPEN', ['NONE']],
    ['WEP', ['WEP']],
])
const security = values.security ?? 'WPA2_PSK'
const allowedCiphers = ciphersBySecurity.get(security)
if (!allowedCiphers) {
    console.error(`Unsupported --security. Use one of: ${[...ciphersBySecurity.keys()].join(', ')}`)
    process.exit(1)
}
const cipher = values.cipher ?? allowedCiphers[0]
if (!allowedCiphers.includes(cipher)) {
    console.error(`Unsupported --cipher for ${security}. Use one of: ${allowedCiphers.join(', ')}`)
    process.exit(1)
}
// Without --security an empty password stays allowed: it is how ThinQ1 and Whisen appliances are set up on an open network.
if (values.security !== undefined && security !== 'OPEN' && wifipass === '') {
    usageError(`--security ${security} needs a password`)
}

async function request(xml: string) {
    const socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        // ThinQ1 Wi-Fi modules use legacy TLS renegotiation, which OpenSSL 3 (Node >= 17) refuses by default
        const socket = tls.connect(
            {
                host: host,
                port: 5500,
                rejectUnauthorized: false,
                minVersion: 'TLSv1',
                ciphers: 'ALL:@SECLEVEL=0',
                secureOptions:
                    cryptoConstants.SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION |
                    cryptoConstants.SSL_OP_LEGACY_SERVER_CONNECT,
            },
            () => resolve(socket),
        )
        socket.on('error', reject)
    })

    try {
        socket.write(mtosp.format(xml))

        return await new Promise<string>((resolve, reject) => {
            socket.on('error', reject)

            const splitter = mtosp.splitter()
            socket.on('data', (data) => {
                try {
                    for (const byte of data) splitter(byte, resolve)
                } catch (err) {
                    reject(err)
                }
            })
        })
    } finally {
        socket.destroy()
    }
}

async function thinq1Setup() {
    console.log(`Connecting to ${host}:5500`)
    console.log('Request: deviceinfo')
    let resp = await request(
        `<mTosp><data type="deviceinfo"><time>${Date.now()}</time><reg>000</reg><errorCode>N</errorCode></data></mTosp>`,
    )
    console.log('response:', resp)
    const b64ssid = Buffer.from(wifiname, 'utf-8').toString('base64')
    const b64password = Buffer.from(wifipass, 'utf-8').toString('base64')

    console.log('Request: apinfo')
    // we set the region code to a fake one, `rethink` so that the device will attempt connections to rethink.lgthinq.com
    resp = await request(`<mTosp><data type="apinfo">
		<format>B64</format>
		<bssid>${b64ssid}</bssid>
		<security>WPA_PSK</security>
		<password>${b64password}</password>
		<subCountryCode>DE</subCountryCode>
		<regionalCode>rethink</regionalCode>
	</data></mTosp>`)
    console.log('response:', resp)

    console.log('ThinQ2 setup successful, see rethink-cloud logs for a follow-up')
}

function thinq2Setup() {
    // NOTE: keep the base64 lines at column 0 — no leading whitespace *inside* the PEM. The
    // RTL8720cm "CLIP" firmware (DeviceType 202, protocolVer 4.9) uses a strict PEM parser that
    // rejects in-band tabs/spaces: with indentation it fails its RSA-encrypt step in getDeviceInfo
    // (returns encrypt_val:'' and extra ...encryptRes:ffff) and then loops on /route forever. Older
    // firmware tolerates the whitespace. Same key bytes, just clean framing.
    const publicKey = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEApYRAZXRWijMuWNr9LHOJ
fcPcZHDYcO3CwRF9olsPvtJpkrDXR7jEDA6qPHF1jvJ7ArxDLVj8rbkwXb3oXNmN
Sc+n0DPNDiRgghDaDyJpN0qfzmt06MKdihVScwghyYKWD+oA9d1+j3wy3W32he+X
7FnS+yUmmbQ8cT0PYS7p2E8YtbgHrH+SbUzHAgBbaS8E92l7f0qOpQFmYEyP/OX+
1n0dLdXXJ8kFxCLP2n8Wy6XXTutrT0YuZCxabPVYSKsjLh86MuHEM6V8BdBoZItW
qA1bDeDvjP7QC93lGxmwIYR0H8VVQq7gBZYWpPfsRSfwsE/PCMrF1WS4sPnSauaV
QwIDAQAB
-----END PUBLIC KEY-----
`
    return new Promise<void>((resolve, reject) => {
        console.log(`Connecting to ${host}:5500`)
        const socket = tls.connect({ host: host, port: 5500, rejectUnauthorized: false }, function () {
            console.log('TLS connection established')
            socket.write(
                JSON.stringify({ type: 'request', cmd: 'setDeviceInit', data: { set: 'true', constantConnect: 'Y' } }),
            )
        })

        // Some modules stop answering partway (seen: no reply to setCertInfo on a split WashTower), which
        // would otherwise leave the setup hanging forever.
        socket.setTimeout(30000)
        socket.on('timeout', () => socket.destroy(new Error('ThinQ2 setup timed out waiting for a reply')))

        function onMessage(json: any) {
            console.log(json)

            if (json.type === 'response') {
                if (json.data.result && json.data.result !== '000') {
                    console.warn('Error code returned!')
                    return
                }

                if (json.cmd === 'setDeviceInit')
                    socket.write(
                        JSON.stringify({
                            type: 'request',
                            cmd: 'getDeviceInfo',
                            data: {
                                subCountryCode: 'DE',
                                regionalCode: 'eic',
                                timezone: '+0100',
                                publicKey,
                                constantConnect: 'Y',
                            },
                        }),
                    )
                if (json.cmd === 'getDeviceInfo') {
                    const otp = '0123456789abcdef0123456789abcdef0123456789abcdef'
                    socket.write(
                        JSON.stringify({
                            type: 'request',
                            cmd: 'setCertInfo',
                            data: {
                                otp:
                                    Array.isArray(json.data.arrayData) && json.data.arrayData.length === 2
                                        ? [otp, 'fedcba9876543210fedcba9876543210fedcba9876543210']
                                        : otp,
                                svccode: 'SVC202',
                                // OP is the default. On some firmwares this value affects the target hostname in
                                // the initial HTTPS request, so let's not mess with it without a good reason.
                                // Setting it to QA or ST enables the debug UART :)
                                svcphase: 'OP',
                                constantConnect: 'Y',
                            },
                        }),
                    )
                }
                if (json.cmd === 'setCertInfo') {
                    const b64ssid = Buffer.from(wifiname, 'utf-8').toString('base64')
                    const b64password = Buffer.from(wifipass, 'utf-8').toString('base64')

                    socket.write(
                        JSON.stringify({
                            type: 'request',
                            cmd: 'setApInfo',
                            data: {
                                format: 'B64',
                                ssid: b64ssid,
                                password: b64password,
                                security,
                                cipher,
                                constantConnect: 'Y',
                            },
                        }),
                    )
                }
                if (json.cmd === 'setApInfo')
                    socket.write(JSON.stringify({ type: 'request', cmd: 'releaseDev', data: {} }))
                if (json.cmd === 'releaseDev') {
                    console.log('Setup completed, the device will now connect to your Wi-Fi')
                    socket.destroy()

                    console.log('ThinQ2 setup successful, see rethink-cloud logs for a follow-up')
                    resolve()
                }
            }
        }

        const splitter = jsonSplitter()
        socket.on('data', (data) => {
            try {
                for (const byte of data) splitter(byte, onMessage)
            } catch (err) {
                reject(err)
            }
        })

        socket.on('error', reject)
    })
}

// --- Whisen (HTTP over TLS on port 9000) ----------------------------------------------
// The module presents a 1024-bit certificate with legacy suites, hence the relaxed TLS profile.

function whisenRequest(path: string, body: string, headers?: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        const socket = tls.connect(
            {
                host,
                port: whisen.WHISEN_PORT,
                rejectUnauthorized: false,
                minVersion: 'TLSv1.2',
                maxVersion: 'TLSv1.2',
                ciphers: 'ALL:@SECLEVEL=0',
                secureOptions:
                    cryptoConstants.SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION |
                    cryptoConstants.SSL_OP_LEGACY_SERVER_CONNECT,
            },
            () => {
                console.log(`Request: POST ${path}`)
                socket.write(whisen.request(path, body, headers))
            },
        )
        socket.setTimeout(15000)
        socket.on('data', (d: Buffer) => chunks.push(d))
        socket.on('timeout', () => socket.destroy(new Error('timeout')))
        socket.on('error', reject)
        socket.on('close', () => {
            const reply = Buffer.concat(chunks).toString('utf8')
            console.log('response:', JSON.stringify(reply))
            resolve(reply)
        })
    })
}

async function whisenSetup() {
    console.log(`Connecting to ${host}:${whisen.WHISEN_PORT}`)
    await whisenRequest('/SetDeviceInit', '')

    // Answers 500 on the RAC_056905_WW firmware
    const info = whisen.parseMembers(await whisenRequest('/GetDeviceInfo', ''))
    if (info) console.log('device info:', info)

    // Nation is the country code, sent as subCountryCode by the other setups. The RAC_056905_WW firmware ignores
    // regionalCode and picks its server from Nation: DE makes it connect to eic.lgthinq.com. Must precede
    // SetDeviceConfig: ReleaseDevAp at the end takes the SoftAP down.
    const infoReply = await whisenRequest('/SetDeviceInfo', whisen.deviceInfoBody('DE', 'rethink'))
    if (whisen.statusCode(infoReply) !== 200) throw new Error('SetDeviceInfo rejected')

    const tz = whisen.timezone(-new Date().getTimezoneOffset())
    const cfgReply = await whisenRequest(
        '/SetDeviceConfig',
        whisen.deviceConfigBody(wifiname, wifipass, tz),
        whisen.DEVICE_CONFIG_HEADERS,
    )
    if (whisen.statusCode(cfgReply) !== 200) throw new Error('SetDeviceConfig rejected, appliance left in AP mode')

    await whisenRequest('/ReleaseDevAp', '')
    console.log('Whisen setup successful, see rethink-cloud logs for a follow-up')
}

async function thinqSetup() {
    // We try the ThinQ 1 protocol first. The formatting should be rejected by ThinQ2 appliances. Hopefully.
    try {
        console.log('Trying ThinQ 1 setup')
        await thinq1Setup()
    } catch (err) {
        console.log('ThinQ 1 setup failed', err)
        console.log('Trying ThinQ 2 setup')
        await thinq2Setup()
    }
}

;(async () => {
    // Whisen appliances only listen on port 9000 and ThinQ1/ThinQ2 ones only on 5500, so both can be tried at once
    const setup = thinQ2Only ? thinq2Setup() : Promise.any([whisenSetup(), thinqSetup()])
    await setup.catch((err) => {
        console.log('Setup failed', err)
        process.exitCode = 1
    })
    process.exit()
})()

process.on('exit', () =>
    console.log(`

    Author's request: 

    Once you finish setting up rethink (or encounter a problem), please let
    me know about your experiences by filling out this form:
    		https://forms.gle/B4vUGGZHa8HsfsQW6 
    Thanks!
`),
)
