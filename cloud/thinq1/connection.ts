import { TypedEmitter } from 'tiny-typed-emitter'
import { splitter, make as makeFrame } from '@/util/length_prefixed_frame'
import { Duplex } from 'node:stream'
import { randomUUID } from 'node:crypto'

import log from '@/util/logging'
import { isAck, isAlive, isSetting, Message, MessageBody } from './rti'
import { PendingSettings } from './pending_settings'

type ConnectionEvents = {
    init: (id: string) => void
    packet: (body: MessageBody) => void
    sent: (body: MessageBody) => void
    close: () => void
    error: (error: Error) => void
}

// the device sends 'alive' packets every 60s
const IDLE_TIMEOUT = 90 * 1000

export class Connection extends TypedEmitter<ConnectionEvents> {
    id: string | undefined
    pending = new PendingSettings()
    private failed = false
    private ready = false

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
                } else if (request.Body.CmdWId) {
                    this.pending.acknowledged(request.Body.CmdWId)
                }

                // Don't forward acks downstream, we acknowledge both ends of the connection ourselves.
                // Don't forward 'alive' packets for the same reason
                if (typeof request?.Body === 'object' && !isAck(request.Body) && !isAlive(request.Body))
                    this.emit('packet', request.Body)

                if (!this.ready && (request?.Body?.ReturnCode !== undefined || isAlive(request?.Body ?? {}))) {
                    this.ready = true
                    this.sendPending()
                }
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

    send(body: MessageBody, sentAt = Date.now()) {
        const CmdWId = `n-${randomUUID()}`
        this.pending.sent(CmdWId, body, sentAt)
        // An RAC_056905_WW which gets a setting before it has answered to anything stops responding, and reconnects
        // 20 seconds later. Keep it as pending until then.
        if (!this.ready && isSetting(body)) return
        this.emit('sent', body)
        this.json({
            Header: { 'x-lgedm-deviceId': this.id },
            Body: {
                ...body,
                CmdWId,
            },
        })
    }

    // Settings sent just before the previous connection died may have never reached the device,
    // and the ones since then have been waiting for it to be ready
    private sendPending() {
        for (const { body, sentAt } of this.pending.take()) {
            log('status', `device ${this.id} has not acknowledged ${JSON.stringify(body.Value)} yet, sending it now`)
            this.send(body, sentAt)
        }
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
