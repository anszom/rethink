import { TypedEmitter } from 'tiny-typed-emitter'
import { splitter, make as makeFrame } from '@/util/length_prefixed_frame'
import { Duplex } from 'node:stream'
import { randomUUID } from 'node:crypto'

import log from '@/util/logging'
import { isAck, isAlive, isSetting, Message, MessageBody } from './rti'
import { PendingSettings, Setting } from './pending_settings'

type ConnectionEvents = {
    init: (id: string) => void
    packet: (body: MessageBody) => void
    sent: (body: MessageBody) => void
    close: () => void
    error: (error: Error) => void
}

// the device sends 'alive' packets every 60s
const IDLE_TIMEOUT = 90 * 1000

// up to 6 s observed
const ACK_TIMEOUT = 10 * 1000

export class Connection extends TypedEmitter<ConnectionEvents> {
    id: string | undefined
    pending = new PendingSettings()
    private failed = false
    private ready = false
    private firstCmdWId: string | undefined
    private readonly unacknowledged = new Map<string, Setting>()
    private lastSetting = { CmdWId: '', at: 0 }

    constructor(readonly socket: Duplex) {
        super()
        let timeout: NodeJS.Timeout

        const onTimeout = () => this.socket.destroy()

        timeout = setTimeout(onTimeout, IDLE_TIMEOUT)

        const split = splitter((payload: Buffer) => {
            try {
                clearTimeout(timeout)
                timeout = setTimeout(onTimeout, IDLE_TIMEOUT)

                const str = payload.toString('utf-8')
                log('incoming', str)
                const request = JSON.parse(str) as Message
                const id = request?.Header?.['x-lgedm-deviceId']
                if (typeof id !== 'string' || id.length === 0) throw new Error('Invalid ThinQ1 device id')
                if (!this.id) {
                    this.id = id
                    this.emit('init', id)
                }

                if (request?.Body?.ReturnCode === undefined) {
                    // send ack
                    this.json({
                        Header: { 'x-lgedm-deviceId': id },
                        Body: { CmdWId: request?.Body?.CmdWId, ReturnCode: '0000' },
                    })
                }

                // Don't forward acks downstream, we acknowledge both ends of the connection ourselves.
                // Don't forward 'alive' packets for the same reason
                if (typeof request?.Body === 'object' && !isAck(request.Body) && !isAlive(request.Body))
                    this.emit('packet', request.Body)

                if (request?.Body) this.handleSettings(request.Body)
            } catch (err) {
                this.fail(err)
            }
        })

        this.socket.on('data', (data: Buffer) => {
            try {
                split(data)
            } catch (err) {
                this.fail(err)
            }
        })
        this.socket.on('end', () => {
            try {
                split.end()
            } catch (err) {
                this.fail(err)
            }
        })

        this.socket.on('close', () => {
            clearTimeout(timeout)
            this.emit('close')
        })
        this.socket.on('error', (err) => this.emit('error', err))
    }

    json(json: unknown) {
        const str = JSON.stringify(json)
        log('outgoing', str)
        this.socket.write(makeFrame(str))
    }

    send(body: MessageBody) {
        if (isSetting(body)) {
            this.pending.add(body)
            this.sendNextSetting()
        } else this.transmit(body)
    }

    private transmit(body: MessageBody) {
        const CmdWId = `n-${randomUUID()}`
        this.firstCmdWId ??= CmdWId
        this.emit('sent', body)
        this.json({
            Header: { 'x-lgedm-deviceId': this.id },
            Body: {
                ...body,
                CmdWId,
            },
        })
        return CmdWId
    }

    private handleSettings({ CmdWId, Cmd }: MessageBody) {
        // A status may still belong to the previous connection, so look for the answer to our own command.
        // The first 'alive' comes later, it's for devices which don't answer.
        if (isAlive({ Cmd }) || (CmdWId && CmdWId === this.firstCmdWId)) this.ready = true

        const setting = CmdWId && this.unacknowledged.get(CmdWId)
        if (setting) {
            this.pending.remove(setting)
            this.unacknowledged.delete(CmdWId)
        }
        this.sendNextSetting()
    }

    // An RAC_056905_WW stops responding for a while if it gets a setting before it has answered to anything.
    // If it gets two at once, it acknowledges only the second one, and may ignore the first.
    private sendNextSetting() {
        if (!this.ready) return
        const { CmdWId, at } = this.lastSetting
        if (this.unacknowledged.has(CmdWId) && Date.now() - at < ACK_TIMEOUT) return
        const setting = this.pending.next([...this.unacknowledged.values()])
        if (!setting) return
        this.lastSetting = { CmdWId: this.transmit(setting.body), at: Date.now() }
        this.unacknowledged.set(this.lastSetting.CmdWId, setting)
    }

    destroy() {
        this.socket.destroy()
    }

    private fail(error: unknown) {
        if (this.failed) return
        this.failed = true
        const normalized = error instanceof Error ? error : new Error(String(error))
        this.emit('error', normalized)
        this.socket.destroy()
    }
}
