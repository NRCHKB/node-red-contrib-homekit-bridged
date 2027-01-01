import { EventEmitter } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'
import { editorScripts } from '../test-utils/editor-scripts'

it('preserves node and config descriptions on flow load and node addition (#591)', () => {
    const definitions = new Map<
        string,
        {
            info: () => string
            onadd?: () => void
            category?: string
            nrchkbConfigFields?: string[]
        }
    >()
    const events = new EventEmitter()
    const nodes = [
        { type: 'homekit-service' },
        { type: 'homekit-service2', info: 'Kitchen light' },
        {
            type: 'homekit-status',
            info: '# HomeKit Status\n\n> [!NOTE]\n> Any input message reads the selected HomeKit service and emits a serialized service description.',
        },
    ]
    const configs = [{ type: 'homekit-bridge', info: '' }]
    const before = structuredClone({ nodes, configs })
    const request = {
        done: () => request,
        fail: () => request,
        always: (callback: () => void) => callback(),
    }
    const context = vm.createContext({
        $: Object.assign(() => ({ remove: vi.fn() }), {
            ajax: () => request,
            getJSON: vi.fn(),
        }),
        window: {},
        RED: {
            events,
            nodes: {
                registry: { getNodeTypes: () => [...definitions.keys()] },
                getType: definitions.get.bind(definitions),
                registerType: definitions.set.bind(definitions),
                eachNode: nodes.forEach.bind(nodes),
                eachConfig: configs.forEach.bind(configs),
            },
            validators: { number: vi.fn() },
        },
    })
    vi.useFakeTimers()
    try {
        context.setTimeout = setTimeout
        const files = readdirSync('build/nodes').filter((file) =>
            file.endsWith('.html')
        )
        for (const file of [
            'nrchkb.html',
            ...files.filter((file) => file !== 'nrchkb.html'),
        ]) {
            const html = readFileSync(`build/nodes/${file}`, 'utf8')
            for (const script of editorScripts(html)) {
                vm.runInContext(script, context, { filename: file })
            }
        }
        expect(definitions.size).toBe(7)
        events.emit('flows:loaded')
        vi.advanceTimersByTime(0)
        expect({ nodes, configs }).toStrictEqual(before)
        for (const [type, definition] of definitions) {
            const node = { type }
            definition.onadd?.call(node)
            events.emit('nodes:add', node)
            vi.advanceTimersByTime(0)
            const fallback = definition.info.call(node)
            expect(fallback).toMatch(/^# .+/)
            expect(definition.info.call({ type, info: '' })).toBe(fallback)
            expect(definition.info.call({ type, info: 'Kitchen light' })).toBe(
                ''
            )
            expect(definition.info.call({ type, info: fallback })).toBe('')
            if (type === 'homekit-service2') {
                expect(fallback).toContain('{"On": true}')
            }
            expect(node).toStrictEqual({ type })
        }
        // A newly installed plugin must expose a typed reference even though
        // Node-RED has already parsed the plugin instance's original defaults.
        definitions.set('fixture-server', {
            info: () => '',
            category: 'config',
            nrchkbConfigFields: ['server'],
        })
        events.emit('registry:node-type-added', 'fixture-server')
        expect(definitions.get('homekit-plugin-instance')).toMatchObject({
            defaults: {
                'ref_fixture-server_server': {
                    type: 'fixture-server',
                    _type: { types: ['fixture-server'], array: false },
                },
            },
        })
    } finally {
        vi.useRealTimers()
    }
})
