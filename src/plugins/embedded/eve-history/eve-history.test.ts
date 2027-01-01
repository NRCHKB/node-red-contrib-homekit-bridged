import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    Accessory,
    Characteristic,
    Service,
    uuid,
} from '@homebridge/hap-nodejs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EveHistoryData, EveS2R1, EveS2R2, EveS2W1 } from './hap'
import { factory } from './index'
import { encode, expose, validate } from './protocol'
import { Sampler } from './sampling'
import { History, now } from './store'

describe('Eve History', () => {
    let dir: string
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'eve-history-'))
    })
    afterEach(async () => {
        vi.useRealTimers()
        await rm(dir, { recursive: true, force: true })
    })
    const store = () => new History(join(dir, 'data.json'), 'switch', 1, 2)
    it('reports the deployed profile and updates statistics after import and reset', async () => {
        const register = vi.fn()
        await factory.attach({
            accessory: new Accessory('Test', uuid.generate('editor')),
            config: { profile: 'switch' },
            runtime: {
                closing: false,
                storagePath: () => dir,
                register,
                warn: vi.fn(),
                error: vi.fn(),
            },
        })
        const { admin, detach } = register.mock.calls[0][0]
        try {
            const empty = await admin({ action: 'stats' })
            expect(empty.rows).toMatchObject({
                'Deployed profile': 'Switch',
                'History records': '0',
                'Oldest (UTC)': '—',
            })
            const records = [{ time: now(), status: 1 }]
            const result = await admin({
                action: 'import',
                confirm: true,
                data: { profile: 'switch', records },
            })
            expect(result.rows['History records']).toBe('1')
            expect(result.rows['Latest (UTC)']).not.toBe('—')
            expect((await admin({ action: 'export' })).items).toEqual(records)
            const reset = await admin({ action: 'reset', confirm: true })
            expect(reset.rows['History records']).toBe('0')
        } finally {
            await detach()
        }
    })
    it('encodes reference layouts, negative temperatures and scaled power', () => {
        const time = now()
        const vectors = [
            [
                'weather',
                { temp: -1, humidity: 50, pressure: 1000 },
                '079cff88131027',
            ],
            ['energy', { power: 1000 }, '1f00000000102700000000'],
            [
                'room',
                { temp: 0, humidity: 0, ppm: 400 },
                '0f000000009001000000',
            ],
            [
                'room2',
                { temp: 0, humidity: 0, voc: 1 },
                '7f0000000001000054a80f01',
            ],
            ['switch', { status: 1 }, '0101'],
            ['door', { status: 0 }, '0100'],
            ['motion', { status: 1 }, '0201'],
            [
                'thermo',
                { currentTemp: 20, setTemp: 21, valvePosition: 50 },
                '1fd0073408320000',
            ],
            ['aqua', { status: 1 }, '0501300c'],
            ['aqua', { status: 0, waterAmount: 1 }, '07000100000000000000300c'],
        ] as const
        for (const [profile, values, hex] of vectors) {
            const row = { ...values, time }
            validate(profile, row, time)
            const b = encode(profile, row, 2, time - 10)
            expect(b[0]).toBe(b.length)
            expect(b.subarray(1).toString('hex')).toBe('020000000a000000' + hex)
        }
    })
    it('sorts, deduplicates, validates atomically, retains, reopens and recovers', async () => {
        const h = store(),
            t = now()
        const rows = [0, 1, 2].map((n) => ({ time: t - n, status: n % 2 }))
        await h.open()
        await h.command({ import: rows })
        expect(h.state.rows).toEqual([rows[1], rows[0]])
        const first = h.state.first
        h.add([rows[0]])
        expect(h.state.first).toBe(first)
        expect(() => h.add([rows[1], { time: t, status: 3 }])).toThrow()
        await h.flush()
        await h.command({ append: { time: t, status: 1 } })
        await h.flush()
        const loaded = store()
        await loaded.open()
        expect(loaded.state).toEqual(h.state)
        await writeFile(h.file, 'broken')
        const restored = store()
        await restored.open()
        expect(restored.state).toEqual(h.state)
        await expect(restored.command({ reset: {} })).rejects.toThrow()
        await restored.command({ delete: { from: t, to: t, confirm: true } })
        expect(await restored.command({ export: {} })).toMatchObject({
            total: 1,
            records: [rows[1]],
        })
        const reopened = store()
        await reopened.open()
        expect(reopened.state.rows).toEqual([rows[1]])
        await restored.command({ reset: { confirm: true } })
        expect(await restored.command({ query: {} })).toMatchObject({
            total: 0,
        })
    })
    it('records a lone temperature and leaves a gap after timeout', () => {
        vi.useFakeTimers()
        const h = new History(join(dir, 'data'), 'weather', 1, 10)
        const s = new Sampler(h, 60, 'timeout', 90, vi.fn())
        const t = now()
        s.update('temp', 21, t)
        vi.advanceTimersByTime(120000)
        s.tick(t + 60)
        s.tick(t + 120)
        expect(h.state.rows).toEqual([{ time: t + 60, temp: 21 }])
        expect(
            encode('weather', h.state.rows[0], 2, t).subarray(9).toString('hex')
        ).toBe('013408')
    })
    it('expires records without new measurements', () => {
        vi.useFakeTimers()
        const h = store()
        h.add([{ time: now(), status: 0 }])
        vi.setSystemTime(Date.now() + 86401000)
        h.prune()
        expect(h.state.rows).toEqual([])
    })
    it('answers status, start, continuation, end and incremental requests over HAP', async () => {
        const h = store(),
            t = now()
        const service = new EveHistoryData()
        h.changed = expose(service, 'switch', 2, () => h.state)
        h.add([
            { time: t - 1, status: 0 },
            { time: t, status: 1 },
        ])
        const read = async (c: Characteristic) =>
            Buffer.from(String(await c.handleGetRequest()), 'base64')
        const status = await read(service.getCharacteristic(EveS2R1))
        expect(status.readUInt16LE(15)).toBe(3)
        const request = async (address: number) => {
            const b = Buffer.from('01140100000000', 'hex')
            b.writeUInt32LE(address, 2)
            await service
                .getCharacteristic(EveS2W1)
                .handleSetRequest(b.toString('base64'))
        }
        const data = service.getCharacteristic(EveS2R2)
        await request(1)
        const frame = await read(data)
        expect(frame.length).toBe(43)
        expect(frame[9]).toBe(129)
        expect(await read(data)).toEqual(Buffer.from([0]))
        await request(3)
        expect(await read(data)).toEqual(frame.subarray(32))
    })
    it('integrates power over time and skips stale windows', () => {
        vi.useFakeTimers()
        const h = new History(join(dir, 'data'), 'energy', 1, 100)
        const sampler = new Sampler(h, 600, 'timeout', 600, vi.fn())
        const t = now()
        sampler.update('power', 10, t)
        sampler.update('power', 50, t + 150)
        vi.advanceTimersByTime(1200000)
        sampler.tick(t + 600)
        sampler.tick(t + 1200)
        expect(h.state.rows).toEqual([{ time: t + 600, power: 40 }])
    })
    it('ignores ambiguous sources, supports manual mapping and detaches listeners', () => {
        const a = new Accessory('Device', uuid.generate('test'))
        const one = a.addService(new Service.Switch('First', 'one'))
        a.addService(new Service.Switch('Second', 'two'))
        const h = store(),
            warn = vi.fn()
        const sampler = new Sampler(h, 600, 'timeout', 1800, warn)
        sampler.bind(a, {})
        expect(warn).toHaveBeenCalledOnce()
        sampler.bind(a, { status: { service: 'one' } })
        one.updateCharacteristic(Characteristic.On, true)
        expect(h.state.rows[0].status).toBe(1)
        sampler.close()
        one.updateCharacteristic(Characteristic.On, false)
        expect(h.state.rows[0].status).toBe(1)
    })
})
