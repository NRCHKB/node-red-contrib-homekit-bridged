import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { editorScripts } from '../test-utils/editor-scripts'

type RegisteredNode = {
    outputLabels: (this: Record<string, unknown>, index: number) => string
    oneditprepare: (this: Record<string, unknown>) => void
    oneditsave: (this: Record<string, unknown>) => boolean | void
}

const loadEditorDefinition = (filename: string, nodeType: string) => {
    const html = readFileSync(resolve(process.cwd(), filename), 'utf8')
    const scripts = editorScripts(html).join('\n')
    const registeredNodes: Record<string, RegisteredNode> = {}
    let editorValues: Record<
        string,
        { attr?: Record<string, string>; val: string }
    > = {}
    const data = new Map<string, unknown>()
    let pluginCallback: ((plugins: unknown[]) => void) | undefined
    const jqueryStub = (selector: string, attrs?: { id?: string }) => ({
        data: (name: string, value?: unknown) => {
            if (value !== undefined) data.set(selector + name, value)
            return data.get(selector + name)
        },
        addClass: () => jqueryStub(selector),
        attr: (name: string) => editorValues[selector]?.attr?.[name],
        hide: () => jqueryStub(selector),
        remove: () => {
            delete editorValues[selector]
            return jqueryStub(selector)
        },
        appendTo: () => jqueryStub(selector),
        change: () => jqueryStub(selector),
        each: () => jqueryStub(selector),
        empty: () => jqueryStub(selector),
        filter: () => jqueryStub(selector),
        find: () => jqueryStub(selector),
        on: () => jqueryStub(selector),
        text: () => jqueryStub(selector),
        val: (value?: string) => {
            if (attrs?.id) selector = '#' + attrs.id
            if (value !== undefined) {
                editorValues[selector] = {
                    ...(editorValues[selector] ?? {}),
                    val: String(value),
                }
                return jqueryStub(selector)
            }

            return editorValues[selector]?.val ?? ''
        },
    })

    const context = vm.createContext({
        structuredClone,
        $: Object.assign(jqueryStub, {
            getJSON: (url: string, callback: (plugins: unknown[]) => void) => {
                if (url === 'nrchkb/plugins') pluginCallback = callback
                return { fail: () => undefined }
            },
        }),
        document: { getElementById: () => null },
        appendNRCHKBLogLevelRow: () => undefined,
        nrchkbMountValues: () => undefined,
        nrchkbText: (key: string) => key,
        serviceTypes: {},
        sortSelectOptionsByLabel: () => undefined,
        RED: {
            nodes: {
                node: (id: string) => ({ pluginId: id }),
                filterNodes: () => [],
                subflow: () => undefined,
                getType: (type: string) => registeredNodes[type],
                registerType: (type: string, definition: RegisteredNode) => {
                    registeredNodes[type] = definition
                },
                registry: {
                    getNodeTypes: () => Object.keys(registeredNodes),
                },
            },
            validators: {
                number: () => () => true,
            },
        },
        cameraConfigRequiredField: () => true,
        isValueDefined: (value: unknown) =>
            value !== undefined && value !== null,
        nrchkbVersion: 'test',
        setTimeout: () => undefined,
        versionValidator: () => true,
    })

    vm.runInContext(scripts, context)

    return {
        definition: registeredNodes[nodeType],
        loadPlugins: (plugins: unknown[]) => pluginCallback?.(plugins),
        setEditorValues: (
            values: Record<
                string,
                { attr?: Record<string, string>; val: string }
            >
        ) => {
            editorValues = values
        },
        getEditorValue: (selector: string) => editorValues[selector]?.val,
    }
}

describe('service node editor', () => {
    it.each([
        ['Switch', 'events', 1],
        ['Switch', 'legacy', 2],
        ['Camera', 'events', 2],
        ['Camera', 'legacy', 3],
    ] as const)(
        'appends a single command output after %s %s ports',
        (serviceName, outputMode, base) => {
            const { definition, setEditorValues, loadPlugins, getEditorValue } =
                loadEditorDefinition(
                    'build/nodes/service2.html',
                    'homekit-service2'
                )
            const node = { serviceName, outputMode, outputs: base }
            const values = {
                '#node-input-serviceName option:selected': { val: serviceName },
                '#node-input-outputMode': { val: outputMode },
            }
            setEditorValues({ ...values })
            definition.oneditprepare.call(node)
            loadPlugins([
                {
                    id: 'pkg:a',
                    displayName: 'First',
                    capabilities: { commands: true },
                },
                {
                    id: 'pkg:b',
                    displayName: 'Second',
                    capabilities: { commands: true },
                },
            ])
            setEditorValues({
                ...values,
                '#node-input-plugins': {
                    val: '[{"id":"pkg:a"},{"id":"pkg:b"}]',
                },
            })
            definition.oneditsave.call(node)
            expect(node.outputs).toBe(base + 1)
            expect(definition.outputLabels.call(node, base)).toBe(
                'service.outputPluginResults'
            )
            if (serviceName === 'Camera')
                expect(definition.outputLabels.call(node, base - 1)).toBe(
                    'service.outputCameraSnapshot'
                )
            setEditorValues({
                ...values,
                '#node-input-plugin1': { val: 'pkg:a' },
            })
            definition.oneditsave.call(node)
            expect(node.outputs).toBe(base + 1)
            setEditorValues({
                ...values,
                '#node-input-plugins': { val: '[{"id":"pkg:other"}]' },
            })
            definition.oneditsave.call(node)
            expect(node.outputs).toBe(base)
            expect(
                JSON.parse(getEditorValue('#node-input-outputs')!)[base]
            ).toBe(-1)
        }
    )

    it.each([
        ['events', 'legacy', 2, { 0: 0, 1: 2, set: 1 }],
        ['legacy', 'events', 3, { 0: 0, 1: -1, 2: 1 }],
        ['legacy', 'events', 4, { 0: 0, 1: -1, 2: 1, 3: 2 }],
    ] as const)(
        'preserves Camera links from %s to %s with %i outputs',
        (outputMode, next, outputs, map) => {
            const { definition, setEditorValues, getEditorValue } =
                loadEditorDefinition(
                    'build/nodes/service2.html',
                    'homekit-service2'
                )
            setEditorValues({
                '#node-input-serviceName option:selected': { val: 'Camera' },
                '#node-input-outputMode': { val: next },
            })
            definition.oneditsave.call({
                serviceName: 'Camera',
                outputMode,
                outputs,
            })
            expect(
                JSON.parse(getEditorValue('#node-input-outputs') ?? 'null')
            ).toEqual(map)
        }
    )

    it('moves snapshot and plugin wires when changing mode before plugin metadata arrives', () => {
        const { definition, setEditorValues, getEditorValue } =
            loadEditorDefinition(
                'build/nodes/service2.html',
                'homekit-service2'
            )
        const node = { serviceName: 'Camera', outputMode: 'events', outputs: 3 }
        setEditorValues({
            '#node-input-serviceName option:selected': { val: 'Camera' },
            '#node-input-outputMode': { val: 'legacy' },
            '#node-input-plugins': { val: '[{"id":"pkg:a"}]' },
        })
        definition.oneditsave.call(node)
        expect(node.outputs).toBe(4)
        expect(JSON.parse(getEditorValue('#node-input-outputs')!)).toEqual({
            0: 0,
            1: 2,
            2: 3,
            set: 1,
        })
    })

    it('keeps an imported Service 2 switch unchanged on open and Done', () => {
        const { definition, setEditorValues, getEditorValue } =
            loadEditorDefinition(
                'build/nodes/service2.html',
                'homekit-service2'
            )
        const node = {
            isParent: true,
            bridge: 'old-bridge',
            accessoryId: '',
            parentService: '',
            serviceName: 'Switch',
            outputMode: 'legacy',
            outputs: 2,
        }
        const before = structuredClone(node)
        const slots = Array.from({ length: 8 }, (_, i) => 'plugin' + (i + 1))
        setEditorValues({
            '#node-input-serviceName option:selected': { val: 'Switch' },
            '#node-input-outputMode': { val: 'legacy' },
            ...Object.fromEntries(
                slots.map((slot) => ['#node-input-' + slot, { val: '' }])
            ),
        })
        definition.oneditprepare.call(node)
        expect(node).toStrictEqual(before)
        definition.oneditsave.call(node)
        // Node-RED applies matching inputs after oneditsave.
        for (const key of ['plugins', ...slots]) {
            const value = getEditorValue('#node-input-' + key)
            if (value != null) Object.assign(node, { [key]: value })
        }
        expect(node).toStrictEqual(before)
    })

    it('saves host changes and leaves plugin edits for Node-RED to apply', () => {
        const { definition, setEditorValues, getEditorValue } =
            loadEditorDefinition(
                'build/nodes/service2.html',
                'homekit-service2'
            )
        const node = {
            bridge: 'old-bridge',
            serviceName: 'Switch',
            plugin1: 'old-instance',
            plugins: [{ id: 'old-plugin' }],
        }
        setEditorValues({
            '#node-config-input-isParent': { val: 'true' },
            '#node-config-input-hostType': { val: '1' },
            '#node-input-serviceName option:selected': { val: 'Camera' },
            '#node-input-outputMode': { val: 'legacy' },
            '#node-input-plugins': { val: '[]' },
            '#node-input-plugin1': { val: '_ADD_' },
            '#node-input-plugin2': { val: 'new-instance' },
        })
        definition.oneditsave.call(node)
        expect(node).toMatchObject({
            bridge: '',
            hostType: '1',
            serviceName: 'Camera',
            outputs: 3,
            pluginSetupComplete: true,
            plugin1: 'old-instance',
        })
        expect(getEditorValue('#node-input-plugins')).toBe('[]')
        expect(getEditorValue('#node-input-plugin1')).toBe('')
        expect(getEditorValue('#node-input-plugin2')).toBe('new-instance')
    })

    it.each([
        ['build/nodes/service.html', 'homekit-service'],
        ['build/nodes/service2.html', 'homekit-service2'],
    ])(
        'clears stale bridge and accessory values when saving a linked %s service',
        (filename, nodeType) => {
            const { definition, getEditorValue, setEditorValues } =
                loadEditorDefinition(filename, nodeType)
            const node = {
                accessoryId: 'old-accessory',
                bridge: 'old-bridge',
                hostType: '0',
                isParent: true,
                parentService: '',
                serviceName: 'Switch',
            }

            setEditorValues({
                '#node-config-input-isParent': { val: 'false' },
                '#node-config-input-hostType': { val: '0' },
                '#node-input-accessoryId': { val: 'old-accessory' },
                '#node-input-bridge': { val: 'old-bridge' },
                '#node-input-parentService option:selected': {
                    attr: { hostType: '0' },
                    val: 'parent-service',
                },
                '#node-input-serviceName option:selected': { val: 'Lightbulb' },
            })

            definition.oneditsave.call(node)

            expect(node).toMatchObject({
                accessoryId: '',
                bridge: '',
                hostType: '0',
                isParent: false,
                parentService: 'parent-service',
                serviceName: 'Lightbulb',
            })
            expect(getEditorValue('#node-input-accessoryId')).toBe('')
            expect(getEditorValue('#node-input-bridge')).toBe('')
        }
    )
})
