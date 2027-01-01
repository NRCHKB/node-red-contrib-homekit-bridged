import {
    copyFile,
    mkdir,
    readFile,
    rename,
    stat,
    writeFile,
} from 'node:fs/promises'
import { dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { type Profile, type Reading, validate } from './protocol'

export const now = () => Math.floor(Date.now() / 1000)
export function integer(value: unknown, min: number, max: number) {
    if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < min ||
        value > max
    )
        throw Error('Expected integer from ' + min + ' to ' + max)
    return value
}
type State = { rows: Reading[]; first: number; base?: number }
export class History {
    state: State = { rows: [], first: 1 }
    changed = (invalidate: boolean) => {
        void invalidate
    }
    private dirty = false
    private pending = Promise.resolve()
    constructor(
        readonly file: string,
        readonly profile: Profile,
        readonly days: number,
        readonly limit: number
    ) {}
    async open() {
        await mkdir(dirname(this.file), { recursive: true })
        const load = async (path: string) => {
            const { profile, first, rows, base } = JSON.parse(
                await readFile(path, 'utf8')
            )
            if (
                profile !== this.profile ||
                !Array.isArray(rows) ||
                rows.length > 65534
            )
                throw Error('Invalid history file')
            integer(first, 1, 0xffffffff - rows.length)
            const time = now()
            rows.forEach((row, i) => {
                validate(profile, row, time)
                if (i && rows[i - 1].time >= row.time)
                    throw Error('Unsorted history')
            })
            if (rows.length) integer(base, 978307200, rows[0].time)
            this.state = { rows, first, base: rows.length ? base : undefined }
        }
        try {
            await load(this.file)
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
                await load(this.file + '.bak')
                this.dirty = true
            }
        }
        this.prune()
    }
    flush() {
        const save = async () => {
            if (!this.dirty) return
            this.dirty = false
            try {
                const json = JSON.stringify({
                    profile: this.profile,
                    ...this.state,
                })
                const temp = this.file + '.tmp'
                await writeFile(temp, json, { mode: 0o600 })
                await rename(temp, this.file)
                // Never restore deleted or expired measurements from a previous snapshot.
                await copyFile(this.file, temp)
                await rename(temp, this.file + '.bak')
            } catch (e) {
                this.dirty = true
                throw e
            }
        }
        this.pending = this.pending.catch(() => {}).then(save)
        return this.pending
    }
    private commit(rows: Reading[], rewrite = false) {
        const old = this.state
        const cutoff = now() - this.days * 86400
        let drop = Math.max(0, rows.length - this.limit)
        while (drop < rows.length && rows[drop].time < cutoff) drop++
        if (rows === old.rows && !drop && !rewrite) return
        let first = old.first + (rewrite ? old.rows.length + 1 : drop)
        if (first + rows.length > 0xffffffff) first = 1
        // Keep offsets stable for incremental clients across capacity rollovers.
        const kept = drop ? rows.slice(drop) : rows
        const base =
            kept.length && !rewrite && old.base ? old.base : kept[0]?.time
        this.state = { rows: kept, first, base }
        this.dirty = true
        this.changed(rewrite)
    }
    prune() {
        this.commit(this.state.rows)
    }
    add(batch: Reading[]) {
        if (!Array.isArray(batch) || !batch.length || batch.length > 65534)
            throw Error('Invalid import size')
        const time = now()
        if (
            batch.length === 1 &&
            batch[0]?.time > (this.state.rows.at(-1)?.time ?? 0)
        ) {
            validate(this.profile, batch[0], time)
            if (batch[0].time < time - this.days * 86400)
                throw Error('Outside retention window')
            this.commit([...this.state.rows, { ...batch[0] }])
            return
        }
        const byTime = new Map(this.state.rows.map((r) => [r.time, r]))
        let rewrite = false,
            changed = false
        for (const row of batch) {
            validate(this.profile, row, time)
            if (row.time < time - this.days * 86400)
                throw Error('Outside retention window')
            if (isDeepStrictEqual(byTime.get(row.time), row)) continue
            if (row.time <= (this.state.rows.at(-1)?.time ?? 0)) rewrite = true
            byTime.set(row.time, { ...row })
            changed = true
        }
        if (changed)
            this.commit(
                [...byTime.values()].sort((a, b) => a.time - b.time),
                rewrite
            )
    }
    async command(input: unknown, signal?: AbortSignal) {
        signal?.throwIfAborted()
        if (
            !input ||
            typeof input !== 'object' ||
            Object.keys(input).length !== 1
        )
            throw Error('Expected one history command')
        const [op, arg] = Object.entries(input)[0]
        this.prune()
        const { rows } = this.state
        switch (op) {
            case 'append':
                this.add([{ time: now(), ...arg }])
                break
            case 'import':
                this.add(arg)
                break
            case 'query':
            case 'export': {
                const offset = integer(arg?.offset ?? 0, 0, 65534)
                const limit = integer(arg?.limit ?? 500, 1, 1000)
                const matches = rows.filter(
                    (r) =>
                        r.time >= (arg?.from ?? 0) &&
                        r.time <= (arg?.to ?? Infinity)
                )
                return {
                    profile: this.profile,
                    first: this.state.first,
                    total: matches.length,
                    records: matches
                        .slice(offset, offset + limit)
                        .map((r) => ({ ...r })),
                }
            }
            case 'delete':
            case 'reset': {
                if (arg?.confirm !== true) throw Error('Confirmation required')
                if (op === 'reset') this.commit([], true)
                else {
                    const from = integer(arg.from, 0, now()),
                        to = integer(arg.to, from, now())
                    this.commit(
                        rows.filter((r) => r.time < from || r.time > to),
                        true
                    )
                }
                await this.flush()
                signal?.throwIfAborted()
                break
            }
            case 'stats':
                break
            default:
                throw Error('Unknown history command')
        }
        const current = this.state.rows
        return {
            profile: this.profile,
            count: current.length,
            oldest: current[0]?.time,
            newest: current.at(-1)?.time,
            bytes: (await stat(this.file).catch(() => undefined))?.size ?? 0,
        }
    }
}
