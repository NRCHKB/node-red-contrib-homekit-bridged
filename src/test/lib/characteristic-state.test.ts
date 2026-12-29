import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Characteristic, HAPStatus, Service } from '@homebridge/hap-nodejs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
    ValueStore,
    valueStore,
} = require('../../../build/lib/runtime/ValueStore')
const { validValue } = require('../../../build/lib/runtime/CharacteristicState')
const editor = require('../../../resources/characteristics.js')
const { catalogue } = require('../../../build/lib/CharacteristicCatalogue')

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
            nodeStatusUtils: { setStatus: vi.fn() },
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

it('derives service relationships from HAP and checks effective limits', () => {
    const { entries } = catalogue('Lightbulb')
    expect(entries.find((e: any) => e.key === 'On').group).toBe('Required')
    expect(entries.find((e: any) => e.key === 'Brightness').group).toBe(
        'Optional'
    )
    expect(entries.find((e: any) => e.key === 'ButtonEvent').event).toBe(true)
    const c = new Characteristic.Brightness().setProps({
        maxValue: 80,
        minStep: 5,
    })
    for (const v of [-1, 1, 81, Infinity, NaN, '5'])
        expect(validValue(c, v)).toBe(false)
    expect(validValue(c, 0)).toBe(true)
    expect(validValue(new Characteristic.Name(), '')).toBe(true)
})

describe('Characteristic Properties views', () => {
    const entries = new Map(
        catalogue('Lightbulb').entries.map((e: { key: string }) => [e.key, e])
    )
    it('shows required rows once in Advanced without storing inherited values', () => {
        const doc = { Brightness: { minValue: 3 } }
        const rows = () => editor.advancedRows(doc, entries.values())
        expect([...rows().keys()]).toEqual(['On', 'Brightness'])
        const on = rows().get('On')
        expect(on).toEqual({})
        expect(doc).not.toHaveProperty('On')
        on._nrchkb = { startup: 'wait' }
        editor.storeRow(doc, 'On', on, true)
        expect(rows().get('On')).toEqual({ _nrchkb: { startup: 'wait' } })
        expect([...rows().keys()]).toEqual(['On', 'Brightness'])
        editor.storeRow(doc, 'On', {}, true)
        expect(doc).toEqual({ Brightness: { minValue: 3 } })
        expect(rows().has('On')).toBe(true)
        editor.storeRow(doc, 'Brightness', {}, false)
        expect(doc).toEqual({ Brightness: {} })
    })
    it('infers the view from saved capabilities without adding required rows', () => {
        const doc = editor.parse('{}')
        expect(editor.openingMode(doc, entries)).toBe('basic')
        expect(doc).toEqual({})
        for (const startup of ['normal', 'wait', 'restore', 'default']) {
            const state =
                startup === 'default'
                    ? { startup, defaultValue: false }
                    : { startup }
            expect(
                editor.openingMode(
                    { On: { _nrchkb: state }, Brightness: {} },
                    entries
                )
            ).toBe('basic')
        }
        for (const advanced of [
            { On: { _nrchkb: { startup: 'restore', defaultValue: false } } },
            { On: { _nrchkb: { startup: '${MODE}' } } },
            { Brightness: { minValue: 0 } },
            { CurrentTemperature: {} },
            { MyCustomValue: {} },
            { On: { _nrchkb: { future: true } } },
        ])
            expect(editor.openingMode(advanced, entries)).toBe('advanced')
        expect(editor.friendly('TargetHeatingCoolingState')).toBe(
            'Target Heating/Cooling State'
        )
    })
    it('points to every incompatible value while keeping valid JSON saveable', () => {
        const raw =
            '{"On":{"description":"Room ${NAME}"},"Brightness":{"minValue":18446744073709551615},"Hue":null}'
        const { issues, invalid } = editor.inspect(raw)
        expect(invalid).toBe(false)
        expect(editor.validJSON(raw)).toBe(true)
        expect(issues).toMatchObject([
            { path: 'On.description', offset: raw.indexOf('"Room') },
            { path: 'Brightness.minValue', offset: raw.indexOf('1844') },
            { path: 'Hue', offset: raw.indexOf('null') },
        ])
        expect(editor.inspect('{"On":{},"On":{}}').issues[0].path).toBe('On')
        expect(editor.inspect('{"On":{"_nrchkb":false}}').issues[0].path).toBe(
            'On._nrchkb'
        )
    })
    it('keeps syntax positions aligned after a bare environment reference', () => {
        const raw = '{"Brightness":{"minValue":${MINIMUM},\n}}'
        expect(editor.inspect(raw)).toMatchObject({
            invalid: true,
            issues: [{ offset: raw.indexOf('}}') }],
        })
        const fixed = raw.replace(',\n', '')
        expect(editor.inspect(fixed).issues).toEqual([])
        expect(editor.serialize(editor.parse(fixed))).toContain('${MINIMUM}')
    })
})

it('keeps unknown fields and quoted and unquoted environment syntax during edits', () => {
    const raw =
        '{"On":{"future":{"x":"Room ${NAME}"},"_nrchkb":{"startup":"restore","defaultValue":${SWITCH}}}}'
    const doc = editor.parse(raw)
    doc.On.description = 'new'
    const updated = editor.serialize(doc)
    expect(updated).toContain('"Room ${NAME}"')
    expect(updated).toContain('"defaultValue": ${SWITCH}')
    expect(editor.validJSON(updated)).toBe(true)
    expect(editor.parse(updated)).toEqual(doc)
    for (const bad of [
        '{',
        '{"On":{},"On":{}}',
        '{"On":{"minValue":18446744073709551615}}',
        '{"On":${OBJECT}}',
    ])
        expect(() => editor.parse(bad)).toThrow()
    expect(
        editor.problem(
            { format: 'bool' },
            { startup: 'default', defaultValue: false }
        )
    ).toBe('')
    expect(
        editor.problem({ format: 'int', maxValue: 3 }, { defaultValue: 4 })
    ).toBeTruthy()
})

it('expands only configured overrides and non-default startup rows', () => {
    for (const row of [{}, { _nrchkb: { startup: 'normal' } }])
        expect(editor.nonDefault(row)).toBe(false)
    for (const row of [
        { minValue: 0 },
        { sensitive: false },
        { _nrchkb: { startup: 'wait' } },
        { _nrchkb: { defaultValue: false } },
        { _nrchkb: { startup: 'restore' } },
    ])
        expect(editor.nonDefault(row)).toBe(true)
})
it('limits numeric range and unit hints to numeric HAP formats', () => {
    for (const format of ['bool', 'data', 'tlv8', 'string', undefined])
        expect(editor.numericFormat(format)).toBe(false)
    for (const format of [
        'uint8',
        'uint16',
        'uint32',
        'uint64',
        'int',
        'float',
    ])
        expect(editor.numericFormat(format)).toBe(true)
})
