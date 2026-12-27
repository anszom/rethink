import log from '@/util/logging'
import { isSetting, MessageBody } from './rti'

// The device can stay silent for over a minute before it reconnects, without the old connection ever being closed.
// An older setting may no longer be what the user wants.
const MAX_AGE = 180 * 1000

type Pending = { body: MessageBody; sentAt: number }

// The settings which the device hasn't acknowledged yet, only the last value of each.
// Other commands (e.g. starting a washing program) may not be safe to repeat, so they are not kept.
export class PendingSettings {
    private readonly pending = new Map<string, Pending & { cmdWId: string }>()

    sent(cmdWId: string, body: MessageBody, sentAt: number) {
        if (!isSetting(body)) return
        const [key] = Object.keys(body.Value)
        this.pending.delete(key) // keep the map in the order of sending
        this.pending.set(key, { cmdWId, body, sentAt })
    }

    acknowledged(cmdWId: string) {
        for (const [key, entry] of this.pending) if (entry.cmdWId === cmdWId) this.pending.delete(key)
    }

    take(): Pending[] {
        const entries = [...this.pending.values()]
        this.pending.clear()
        return entries.filter(({ body, sentAt }) => {
            const recent = Date.now() - sentAt < MAX_AGE
            if (!recent) log('status', `giving up on ${JSON.stringify(body.Value)}, never acknowledged`)
            return recent
        })
    }
}
