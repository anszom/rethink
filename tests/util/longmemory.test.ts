import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createLongMemoryProvider } from '@/util/longmemory'

describe('LongMemory provider', () => {
    test('recalls what was ingested through the installed longmemory package', async (t) => {
        const memory = await createLongMemoryProvider().catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ERR_MODULE_NOT_FOUND') {
                t.skip('longmemory is not installed')
                return
            }
            throw error
        })
        if (!memory) {
            return
        }
        try {
            await memory.ingest({ user_id: 'alice', text: 'I prefer TypeScript' })
            const result = (await memory.recall({ text: 'What language?', mode: 'strict' })) as {
                items: { node: { content: { raw: string } } }[]
            }
            assert.equal(result.items[0]?.node.content.raw, 'I prefer TypeScript')
        } finally {
            await memory.close()
        }
    })
})
