// Optional, opt-in adapter for the official npm `longmemory` package.
//
// The package is an optional dependency and is imported lazily, so the default rethink
// runtime never loads it unless a caller explicitly creates a provider here. It is ESM-only
// and needs Node.js >=20 (the same floor as rethink). A regular `npm install` is enough for
// the in-memory default, which needs no external service. The persistent form
// ({ store: 'sqlite', db_path }) additionally needs longmemory's native better-sqlite3
// binding to have been built during install.

export type LongMemoryProviderOptions = {
    store?: 'sqlite'
    db_path?: string
    tenant_id?: string
    user_id?: string
}

export type LongMemoryIngest = {
    user_id: string
    text: string
}

export type LongMemoryRecall = {
    text: string
    mode?: 'strict'
}

export type LongMemoryProvider = {
    ingest(entry: LongMemoryIngest): Promise<unknown>
    recall(query: LongMemoryRecall): Promise<unknown>
    close(): Promise<void>
}

type LongMemoryModule = {
    createMemory(options?: LongMemoryProviderOptions): Promise<LongMemoryProvider>
}

export async function createLongMemoryProvider(options: LongMemoryProviderOptions = {}): Promise<LongMemoryProvider> {
    // `longmemory` is optional, so use a non-literal specifier and keep the import lazy:
    // `tsc` must not require the package's declarations when it is not installed.
    const packageName = 'longmemory'
    const { createMemory } = (await import(packageName)) as LongMemoryModule
    const memory = Object.keys(options).length === 0 ? await createMemory() : await createMemory(options)
    return {
        ingest: (entry) => memory.ingest(entry),
        recall: (query) => memory.recall(query),
        close: () => memory.close(),
    }
}
