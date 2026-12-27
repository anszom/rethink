import log from '@/util/logging'
import { MessageBody } from './rti'

// The device can stay silent for over a minute before it reconnects, without the old connection ever being closed.
// An older setting may no longer be what the user wants.
const MAX_AGE = 180 * 1000

export type Setting = { body: MessageBody & { Value: object }; since: number }

// The settings which the device hasn't acknowledged yet, only the last value of each.
// Other commands (e.g. starting a washing program) may not be safe to repeat, so they are not kept.
export class PendingSettings {
    private readonly pending = new Map<string, Setting>()

    add(body: Setting['body']) {
        const [key] = Object.keys(body.Value)
        this.pending.delete(key) // keep the map in the order of sending
        this.pending.set(key, { body, since: Date.now() })
    }

    remove(setting: Setting) {
        for (const [key, value] of this.pending) if (value === setting) this.pending.delete(key)
    }

    next(alreadySent: Setting[]) {
        for (const setting of this.pending.values()) {
            if (Date.now() - setting.since >= MAX_AGE) {
                log('status', `giving up on ${JSON.stringify(setting.body.Value)}, never acknowledged`)
                this.remove(setting)
            } else if (!alreadySent.includes(setting)) return setting
        }
    }
}
