import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createLongMemoryProvider } from '@/util/longmemory'

describe('LongMemory provider', () => {
    test('recalls what was ingested through the installed longmemory package', async () => {
        const memory = await createLongMemoryProvider()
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
