import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net'
import { afterEach, before, beforeEach, test } from 'node:test'
import express from 'express'
import { DeviceAcceptor, type Device } from '@/cloud/thinq1/device'
import { routes } from '@/cloud/thinq1/http'
import { type MessageBody } from '@/cloud/thinq1/rti'
import type { Config } from '@/util/config'
import { make, splitter } from '@/util/length_prefixed_frame'

const DEVICE_ID = '48552db0-1ab4-11e9-b4fb-7c1c4ec8cc53'

const setting = (key: string, value: string): MessageBody => ({
    Cmd: 'Control',
    CmdOpt: 'Set',
    Value: { [key]: value },
    Format: 'B64',
    Data: '',
})

// The appliance's side of the connection
class Appliance {
    readonly received: MessageBody[] = []
    acks = true

    private constructor(readonly socket: Socket) {
        const split = splitter((payload) => {
            const body = JSON.parse(payload.toString()).Body as MessageBody
            if (body.ReturnCode !== undefined) return
            this.received.push(body)
            if (this.acks || body.Cmd?.startsWith('sync-')) this.send({ CmdWId: body.CmdWId, ReturnCode: '0000' })
        })
        socket.on('data', split)
        socket.on('error', () => {})
    }

    // connected and introduced, but it has not answered to anything yet
    static async introduce() {
        const socket = connect((server.address() as AddressInfo).port, '127.0.0.1')
        await once(socket, 'connect')
        const appliance = new Appliance(socket)
        const connected = once(acceptor, 'newDevice')
        appliance.send({ CmdWId: 'boot', Cmd: 'DevInfo', Format: 'B64', Data: '' })
        const [device] = (await connected) as [Device]
        return { appliance, device }
    }

    static async connect({ acks = true } = {}) {
        const { appliance, device } = await Appliance.introduce()
        appliance.acks = acks
        await settle(appliance, device)
        return { appliance, device }
    }

    send(body: MessageBody) {
        this.socket.write(make(JSON.stringify({ Header: { 'x-lgedm-deviceId': DEVICE_ID }, Body: body })))
    }

    get settings() {
        return this.received.filter((body) => body.Cmd === 'Control').map((body) => body.Value)
    }
}

// Everything sent before this has been received and answered once it resolves
async function settle(appliance: Appliance, device: Device) {
    const id = `sync-${Math.random()}`
    device.sendRaw({ Cmd: id })
    while (!appliance.received.some((body) => body.Cmd === id)) await once(appliance.socket, 'data')
    const answered = once(device, 'rawPacket')
    appliance.send({ CmdWId: id, Cmd: 'Sync' })
    await answered
}

let acceptor: DeviceAcceptor
let server: Server

// The acceptor only takes appliances which have introduced themselves over HTTP
before(async () => {
    const http = express()
        .use(routes({} as Config))
        .listen(0, '127.0.0.1')
    await once(http, 'listening')
    await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/lgehadm/api/Device/TotalDeviceInfoSvc`, {
        method: 'POST',
        headers: { 'x-lgedm-deviceid': DEVICE_ID, 'x-lgedm-devicetype': '401' },
        body: '<lgedmRoot><modelName>RAC_056905_WW</modelName></lgedmRoot>',
    })
    http.closeAllConnections()
    http.close()
})

const sockets = new Set<Socket>()
beforeEach(async () => {
    acceptor = new DeviceAcceptor()
    server = createServer((socket) => {
        sockets.add(socket)
        acceptor.accept(socket)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
})

afterEach(() => {
    sockets.forEach((socket) => socket.destroy())
    sockets.clear()
    server.close()
})

test('a setting lost with the old connection is sent again on the new one', async () => {
    const first = await Appliance.connect()
    first.appliance.acks = false
    first.device.sendRaw(setting('Operation', '1'))
    first.device.sendRaw(setting('TempCfg', '25'))
    first.device.sendRaw(setting('TempCfg', '26'))
    first.device.sendRaw(setting('Operation', '0'))

    const second = await Appliance.connect()
    while (second.appliance.settings.length < 2) await once(second.appliance.socket, 'data')
    await settle(second.appliance, second.device)
    assert.deepEqual(second.appliance.settings, [{ TempCfg: '26' }, { Operation: '0' }], 'only the last value of each')

    const third = await Appliance.connect()
    await settle(third.appliance, third.device)
    assert.deepEqual(third.appliance.settings, [], 'acknowledged by now')
})

test('settings wait until the device has answered', async () => {
    const first = await Appliance.connect({ acks: false })
    first.device.sendRaw(setting('TempCfg', '26'))

    const { appliance, device } = await Appliance.introduce()
    appliance.acks = false
    const reported: MessageBody[] = []
    device.on('sendRawPacket', (body) => reported.push(body))
    device.sendRaw(setting('Operation', '0'))
    device.sendRaw({ Cmd: 'Mon', CmdOpt: 'Start' })
    while (appliance.received.length === 0) await once(appliance.socket, 'data')

    const leftover = once(device, 'rawPacket')
    appliance.send({ CmdWId: 'from-the-old-connection', ReturnCode: '0000', Format: 'B64', Data: '' })
    await leftover
    device.sendRaw({ Cmd: 'Config' })
    while (appliance.received.length < 2) await once(appliance.socket, 'data')
    assert.deepEqual(
        appliance.received.map((body) => body.Cmd),
        ['Mon', 'Config'],
    )

    appliance.send({ CmdWId: appliance.received[0].CmdWId, ReturnCode: '0000' })
    await settle(appliance, device)
    assert.deepEqual(appliance.settings, [{ TempCfg: '26' }], 'one at a time')

    const { CmdWId } = appliance.received.find((body) => body.Cmd === 'Control')!
    appliance.send({ CmdWId, ReturnCode: '0000' })
    while (appliance.settings.length < 2) await once(appliance.socket, 'data')
    assert.deepEqual(appliance.settings, [{ TempCfg: '26' }, { Operation: '0' }])
    assert.deepEqual(
        reported.filter((body) => body.Value).map((body) => body.Value),
        [{ TempCfg: '26' }, { Operation: '0' }],
        'reported once, when really sent',
    )
})

test('a missing acknowledgement does not hold up the other settings', async (t) => {
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)

    const { appliance, device } = await Appliance.connect({ acks: false })
    device.sendRaw(setting('TempCfg', '26'))
    device.sendRaw(setting('Operation', '0'))
    await settle(appliance, device)
    assert.deepEqual(appliance.settings, [{ TempCfg: '26' }])

    now += 20_000
    await settle(appliance, device)
    while (appliance.settings.length < 2) await once(appliance.socket, 'data')
    assert.deepEqual(appliance.settings, [{ TempCfg: '26' }, { Operation: '0' }])

    device.sendRaw(setting('Jet', '1'))
    const { CmdWId } = appliance.received.filter((body) => body.Cmd === 'Control')[1]
    appliance.send({ CmdWId, ReturnCode: '0000' })
    await settle(appliance, device)
    await settle(appliance, device)
    assert.deepEqual(appliance.settings.slice(2), [{ Jet: '1' }], 'only the last one counts')
})

test('an acknowledged setting is not sent again', async () => {
    const first = await Appliance.connect()
    first.device.sendRaw(setting('TempCfg', '26'))
    await settle(first.appliance, first.device)

    const second = await Appliance.connect()
    await settle(second.appliance, second.device)
    assert.deepEqual(second.appliance.settings, [])
})

test('an old setting is not sent again', async (t) => {
    let now = Date.now()
    t.mock.method(Date, 'now', () => now)

    const first = await Appliance.connect()
    first.appliance.acks = false
    first.device.sendRaw(setting('Operation', '1'))
    now += 100_000

    const second = await Appliance.connect({ acks: false })
    await settle(second.appliance, second.device)
    assert.deepEqual(second.appliance.settings, [{ Operation: '1' }])
    now += 100_000

    const third = await Appliance.connect()
    await settle(third.appliance, third.device)
    assert.deepEqual(third.appliance.settings, [], 'the age counts from the first attempt')
})

test('a setting survives the old connection closing first', async () => {
    const first = await Appliance.connect()
    first.appliance.acks = false
    first.device.sendRaw(setting('TempCfg', '26'))
    const dropped = once(acceptor, 'dropDevice')
    first.appliance.socket.destroy()
    await dropped

    const second = await Appliance.connect()
    await settle(second.appliance, second.device)
    assert.deepEqual(second.appliance.settings, [{ TempCfg: '26' }])
})

test('commands other than single settings are never held or repeated', async () => {
    const both = { ...setting('TempCfg', '26'), Value: { TempCfg: '26', Operation: '1' } }
    const first = await Appliance.introduce()
    first.appliance.acks = false
    first.device.sendRaw(both)
    while (first.appliance.settings.length === 0) await once(first.appliance.socket, 'data')
    assert.deepEqual(first.appliance.settings, [both.Value])
    first.device.sendRaw({ Cmd: 'Control', CmdOpt: 'Operation', Value: 'Start', Format: 'B64', Data: 'AQP/BA==' })
    first.device.sendRaw({ Cmd: 'Mon', CmdOpt: 'Start' })

    const second = await Appliance.connect()
    await settle(second.appliance, second.device)
    assert.deepEqual(
        second.appliance.received.filter((body) => body.Cmd !== undefined && /Control|Mon/.test(body.Cmd)),
        [],
    )
})
