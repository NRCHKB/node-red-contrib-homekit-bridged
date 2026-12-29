import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CharacteristicValue } from '@homebridge/hap-nodejs'
import type { NodeAPI } from 'node-red'

export type Snapshot = {
    identity: string
    values: Record<string, CharacteristicValue>
}
export type StateUpdate =
    | { keys: string[]; identity: string }
    | { key: string; value: CharacteristicValue; identity: string }
const stores = new Map<string, ValueStore>()

// Only the parent owns this file. Keep it outside node-persist's directory,
// which enumerates its own records, and outside HAP pairing storage.
export class ValueStore {
    private records = new Map<string, Snapshot>()
    private timer?: NodeJS.Timeout
    private dirty = false
    private pending = Promise.resolve()
    private readonly file: string
    private readonly warn: (message: string) => void
    constructor(directory: string, warn: (message: string) => void) {
        this.file = path.join(directory, 'nrchkb-characteristics-v1.json')
        this.warn = warn
        try {
            const data = JSON.parse(readFileSync(this.file, 'utf8'))
            if (data?.version !== 1 || !Array.isArray(data.records))
                throw Error()
            for (const row of data.records) {
                if (
                    typeof row?.id !== 'string' ||
                    typeof row.identity !== 'string' ||
                    !row.values ||
                    typeof row.values !== 'object' ||
                    Array.isArray(row.values)
                )
                    continue
                this.records.set(row.id, {
                    identity: row.identity,
                    values: row.values,
                })
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                warn(
                    'Cannot read characteristic state. Starting without saved values.'
                )
        }
    }
    get(id: string) {
        return this.records.get(id)
    }
    remove(id: string) {
        if (this.records.delete(id)) this.changed()
    }
    reconcile(keep: (id: string) => boolean) {
        for (const id of this.records.keys()) if (!keep(id)) this.remove(id)
        if (this.dirty) void this.flush()
    }
    apply(id: string, update: StateUpdate) {
        const previous = this.get(id)
        if ('keys' in update) {
            if (!previous) return
            if (previous.identity !== update.identity) return this.remove(id)
            for (const key of Object.keys(previous.values)) {
                if (!update.keys.includes(key)) {
                    delete previous.values[key]
                    this.changed()
                }
            }
            if (!Object.keys(previous.values).length) this.remove(id)
            return
        }
        const current =
            previous?.identity === update.identity
                ? previous
                : { identity: update.identity, values: Object.create(null) }
        if (current.values[update.key] === update.value) return
        current.values[update.key] = update.value
        this.records.set(id, current)
        this.changed()
    }
    private changed() {
        this.dirty = true
        this.timer ??= setTimeout(() => void this.flush(), 5000).unref()
    }
    flush() {
        clearTimeout(this.timer)
        this.timer = undefined
        if (!this.dirty) return this.pending
        this.dirty = false
        this.pending = this.pending
            .then(async () => {
                const records = Array.from(this.records, ([id, record]) => ({
                    id,
                    ...record,
                }))
                const temp = this.file + '.tmp'
                await mkdir(path.dirname(this.file), { recursive: true })
                await writeFile(temp, JSON.stringify({ version: 1, records }), {
                    mode: 0o600,
                })
                await rename(temp, this.file)
            })
            .catch(() => {
                this.warn(
                    'Could not save characteristic state. Retrying in five seconds.'
                )
                this.changed()
            })
        return this.pending
    }
}

export function valueStore(RED: NodeAPI | undefined, create = false) {
    if (!RED) return undefined
    const directory =
        RED.settings?.userDir ?? path.join(os.homedir(), '.node-red')
    let store = stores.get(directory)
    if (!store && create) {
        store = new ValueStore(directory, (message) => RED.log.warn(message))
        stores.set(directory, store)
    }
    return store
}

const registered = new WeakSet<object>()
export function registerCleanup(RED: NodeAPI) {
    if (!RED.events || registered.has(RED.events)) return
    registered.add(RED.events)
    const directory =
        RED.settings?.userDir ?? path.join(os.homedir(), '.node-red')
    if (existsSync(path.join(directory, 'nrchkb-characteristics-v1.json')))
        valueStore(RED, true)
    RED.events.on('flows:started', () => {
        const store = valueStore(RED)
        if (!store) return
        const ids = new Set<string>()
        RED.nodes.eachNode((definition) => ids.add(definition.id))
        store.reconcile((id) => ids.has(id) || !!RED.nodes.getNode(id))
    })
}
