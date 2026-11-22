import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'

/**
 * Compares `value`, as it would be serialized to JSON (and so published to HA), with the stored
 * snapshot file, ignoring the key order. Run with `UPDATE_SNAPSHOTS=1` to (re)write the file, with
 * the keys sorted so that a rewrite shows only real changes; a missing file fails the test.
 *
 * NOTE: snapshots are meant to guard large changes such as refactors. Keeping a snapshot permanently
 * would introduce churn that is not deemed justified at the moment.
 */
export async function assertSnapshot(file: URL, value: unknown) {
    const actual = JSON.parse(JSON.stringify(value))
    const path = fileURLToPath(file)

    if (process.env.UPDATE_SNAPSHOTS) {
        const options = await prettier.resolveConfig(path)
        fs.mkdirSync(fileURLToPath(new URL('.', file)), { recursive: true })
        fs.writeFileSync(path, await prettier.format(JSON.stringify(sortKeys(actual)), { ...options, filepath: path }))
        return
    }

    assert.ok(fs.existsSync(path), `snapshot ${path} missing, run the test with UPDATE_SNAPSHOTS=1`)
    assert.deepEqual(actual, JSON.parse(fs.readFileSync(path, 'utf8')))
}

/** `value` with the keys of every object sorted; arrays keep their order. */
function sortKeys(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortKeys)
    if (value === null || typeof value !== 'object') return value
    const obj = value as Record<string, unknown>
    return Object.fromEntries(
        Object.keys(obj)
            .sort()
            .map((key) => [key, sortKeys(obj[key])]),
    )
}
