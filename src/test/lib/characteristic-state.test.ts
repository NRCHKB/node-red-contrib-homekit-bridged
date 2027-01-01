import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Characteristic, HAPStatus, Service } from '@homebridge/hap-nodejs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
    ValueStore,
    valueStore,
} = require('../../../build/lib/runtime/ValueStore')

const dirs: string[] = []
function temp() {
    const directory = mkdtempSync(path.join(tmpdir(), 'nrchkb-state-'))
    dirs.push(directory)
    return directory
}
afterEach(() => {
    vi.useRealTimers()
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true })
})

describe.each(['', '2'])('service%s startup', (suffix) => {
    function setup(
        dir: string,
        properties: any,
        service = new Service.Lightbulb('Lamp', 'subtype')
    ) {
        const RED = { settings: { userDir: dir }, log: { warn: vi.fn() } }
        const node: any = {
            RED,
            id: 'light',
            name: 'Lamp',
            config: { name: 'Lamp' },
            service,
            hostNode: { id: 'bridge', config: {} },
            accessory: { UUID: 'accessory' },
            reachable: true,
            warn: vi.fn(),
            send: vi.fn(),
            status: vi.fn(),
            publishTimers: {},
            nodeStatusUtils: { setStatus: vi.fn(), cleanup: vi.fn() },
        }
        const utils = require(
            '../../../build/lib/utils/CharacteristicUtils' + suffix
        )(node)
        node.characteristicProperties = utils.load(service, {
            characteristicProperties: JSON.stringify(properties),
        })
        node.supported = utils.subscribeAndGetSupported(service)
        const input = require('../../../build/lib/utils/ServiceUtils' + suffix)(
            node
        ).onInput
        return {
            node,
            service,
            c: service.getCharacteristic(Characteristic.On),
            input,
            store: valueStore(RED),
        }
    }
    it('counts connected requests once across repeated partial deployments', async () => {
        const {
            MessageCounters,
            setActiveCounters,
        } = require('../../../build/lib/telemetry/MessageCounters')
        const counters = new MessageCounters(Date.now)
        counters.configure(true)
        setActiveCounters(counters)
        const service = new Service.Lightbulb('Lamp', 'subtype')
        const on = service.getCharacteristic(Characteristic.On)
        const connection = { sessionID: 'client' } as never
        const base = ['get', 'set', 'change'].map((event) =>
            on.listenerCount(event)
        )
        try {
            for (let deployment = 1; deployment <= 3; deployment++) {
                const { node, c } = setup(temp(), {}, service)
                await c.handleSetRequest(false)
                await c.handleGetRequest()
                await c.handleSetRequest(true, connection)
                await c.handleGetRequest(connection)
                expect(counters.snapshot().hapEvents).toBe(2 * deployment)
                const utils = require(
                    '../../../build/lib/utils/ServiceUtils' + suffix
                )(node)
                await utils.onClose(false, vi.fn())
                expect(
                    ['get', 'set', 'change'].map((event) =>
                        on.listenerCount(event)
                    )
                ).toEqual(base)
            }
        } finally {
            setActiveCounters()
        }
    })

    it('validates restored values after limits change and isolates subtypes', async () => {
        const dir = temp()
        const config = {
            Brightness: {
                maxValue: 100,
                _nrchkb: { startup: 'restore', defaultValue: 25 },
            },
        }
        const first = setup(dir, config)
        first.service
            .getCharacteristic(Characteristic.Brightness)
            .updateValue(90)
        const read = (service: Service) =>
            service.getCharacteristic(Characteristic.Brightness).value
        expect(read(setup(dir, config).service)).toBe(90)
        config.Brightness.maxValue = 70
        expect(read(setup(dir, config).service)).toBe(25)
        const next = setup(dir, config)
        next.service
            .getCharacteristic(Characteristic.Brightness)
            .updateValue(60)
        expect(
            read(
                setup(dir, config, new Service.Lightbulb('Lamp', 'different'))
                    .service
            )
        ).toBe(25)
        await first.store.flush()
    })
    it('keeps waiting independent of other characteristics and ignores failed writes', async () => {
        const { c, service, node, input } = setup(temp(), {
            On: { _nrchkb: { startup: 'wait' } },
            Brightness: { _nrchkb: { startup: 'default', defaultValue: 60 } },
        })
        expect(
            await service
                .getCharacteristic(Characteristic.Brightness)
                .handleGetRequest()
        ).toBe(60)
        node.reachable = false
        await expect(c.handleSetRequest(true)).rejects.toBe(
            HAPStatus.SERVICE_COMMUNICATION_FAILURE
        )
        node.reachable = true
        await expect(c.handleGetRequest()).rejects.toBe(
            HAPStatus.SERVICE_COMMUNICATION_FAILURE
        )
        input({ payload: { On: false } })
        await new Promise((resolve) => setImmediate(resolve))
        expect(await c.handleGetRequest()).toBe(false)
    })
    it('sets defaults silently, preserving live values until policy changes', () => {
        const dir = temp()
        const props = {
            On: { _nrchkb: { startup: 'default', defaultValue: true } },
            Brightness: {
                maxValue: 80,
                _nrchkb: { startup: 'default', defaultValue: 0 },
            },
        }
        const { c, service, node, store } = setup(dir, props)
        expect(store).toBeUndefined()
        expect(node.send).not.toHaveBeenCalled()
        expect(c.value).toBe(true)
        expect(service.getCharacteristic(Characteristic.Brightness).value).toBe(
            0
        )
        expect(node.characteristicProperties).toEqual({
            On: {},
            Brightness: { maxValue: 80 },
        })
        c.value = false
        expect(setup(dir, props, service).c.value).toBe(false)
        c.value = true
        props.On._nrchkb.defaultValue = false
        expect(setup(dir, props, service).c.value).toBe(false)
    })
    it('keeps GET unavailable after HomeKit writes until valid equal input', async () => {
        const { c, input } = setup(temp(), {
            On: { _nrchkb: { startup: 'wait' } },
        })
        await expect(c.handleGetRequest()).rejects.toBe(
            HAPStatus.SERVICE_COMMUNICATION_FAILURE
        )
        await c.handleSetRequest(true)
        input({ payload: { On: 'invalid' } })
        await expect(c.handleGetRequest()).rejects.toBe(
            HAPStatus.SERVICE_COMMUNICATION_FAILURE
        )
        input({ payload: { On: true } })
        await new Promise((resolve) => setImmediate(resolve))
        expect(await c.handleGetRequest()).toBe(true)
    })
    it('restores accepted writes and clears disabled records', async () => {
        const dir = temp()
        const props = {
            On: { _nrchkb: { startup: 'restore', defaultValue: false } },
        }
        const { c, store } = setup(dir, props)
        await c.handleSetRequest(true)
        expect(setup(dir, props).c.value).toBe(true)
        await store.flush()
        const disk = new ValueStore(dir, vi.fn())
        expect(disk.get('light').values[Characteristic.On.UUID]).toBe(true)
        setup(dir, {})
        await store.flush()
        expect(new ValueStore(dir, vi.fn()).get('light')).toBeUndefined()
    })
    it('rejects event replay and invalid defaults without disabling siblings', () => {
        const { node, c } = setup(temp(), {
            ProgrammableSwitchEvent: {
                _nrchkb: { startup: 'default', defaultValue: 1 },
            },
            On: { _nrchkb: { startup: 'default', defaultValue: true } },
            Brightness: {
                maxValue: 60,
                _nrchkb: { startup: 'default', defaultValue: 70 },
            },
        })
        expect(c.value).toBe(true)
        expect(node.warn).toHaveBeenCalledTimes(2)
        expect(
            node.service.getCharacteristic(
                Characteristic.ProgrammableSwitchEvent
            ).value
        ).not.toBe(1)
    })
})

it('batches without sliding the deadline, suppresses duplicates and recovers from corrupt storage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const dir = temp()
    const file = path.join(dir, 'nrchkb-characteristics-v1.json')
    writeFileSync(file, '{')
    const warn = vi.fn()
    const store = new ValueStore(dir, warn)
    expect(warn).toHaveBeenCalledOnce()
    const put = (value: number) =>
        store.apply('one', { identity: 'host', key: 'key', value })
    put(1)
    vi.advanceTimersByTime(4999)
    put(2)
    expect(readFileSync(file, 'utf8')).toBe('{')
    vi.advanceTimersByTime(1)
    expect(vi.getTimerCount()).toBe(0)
    await store.flush()
    expect(new ValueStore(dir, warn).get('one').values.key).toBe(2)
    put(2)
    expect(vi.getTimerCount()).toBe(0)
    store.apply('one', { identity: 'new service', keys: ['key'] })
    await store.flush()
    expect(new ValueStore(dir, warn).get('one')).toBeUndefined()
})

it('retries a failed atomic write with the latest accepted value', async () => {
    const dir = temp()
    const warn = vi.fn()
    const store = new ValueStore(dir, warn)
    const target = path.join(dir, 'nrchkb-characteristics-v1.json')
    mkdirSync(target)
    const put = (value: number) =>
        store.apply('lamp', { identity: 'host', key: 'brightness', value })
    put(10)
    await store.flush()
    expect(warn).toHaveBeenCalledOnce()
    rmSync(target, { recursive: true })
    put(70)
    await store.flush()
    expect(new ValueStore(dir, warn).get('lamp').values.brightness).toBe(70)
    expect(warn).toHaveBeenCalledOnce()
})
