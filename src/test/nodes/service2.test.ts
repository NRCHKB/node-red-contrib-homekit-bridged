import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
    Accessory,
    Bridge,
    CameraController,
    Characteristic,
    H264Level,
    H264Profile,
    Service,
    SRTPCryptoSuites,
} from '@homebridge/hap-nodejs'
import { loggerSetup } from '@nrchkb/logger'
import helper from 'node-red-node-test-helper'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { migrateNode } from '../../lib/migration/NodeMigration'
import { createAutomaticHomebridgeCameraFfmpegPluginEntry } from '../../plugins/embedded'
import type { NRCHKBPluginAttachContext } from '../../plugins/registry'
import {
    describeCommonSwitchServiceBehavior,
    drainMessages,
} from '../test-utils/common-switch-service-tests'
import { switchService2BridgeFlow } from '../test-utils/data'
import { pluginScenarios } from '../test-utils/plugin-scenarios'
import {
    configureNodeRedTestSettings,
    getServiceNode,
    type TestFlowNode,
    waitForInput,
    withTestStorage,
} from '../test-utils/vitest-helper'

const homekitBridgeNode = require('../../../build/nodes/bridge')
const nrchkb = withTestStorage(require('../../../build/nodes/nrchkb'))
const pluginInstanceNode = require('../../../build/nodes/plugin-instance')
const homekitServiceNode = require('../../../build/nodes/service')
const homekitService2Node = require('../../../build/nodes/service2')
const homekitStandaloneNode = require('../../../build/nodes/standalone')
const { registerPlugin } = require('../../../build/plugins/registry')

const createFakePluginNode = (order: string[]) => (RED: any) => {
    function FakePluginNode(this: any, config: any) {
        RED.nodes.createNode(this, config)
        this.name = config.name
        this.attachNRCHKBPlugin = (context: any) => {
            order.push(this.name)
            return (
                context.accessory.getService(Service.Switch) ??
                context.accessory.addService(
                    Service.Switch,
                    context.serviceInformation.name
                )
            )
        }
    }

    RED.nodes.registerType('fake-nrchkb-plugin', FakePluginNode)
}

const waitForService = async (
    node: { service?: unknown },
    timeoutMs = 5000
) => {
    const started = Date.now()

    while (!node.service) {
        if (Date.now() - started > timeoutMs) {
            throw new Error('Timed out waiting for service setup')
        }

        await new Promise((resolve) => setTimeout(resolve, 25))
    }
}

loggerSetup({
    debugEnabled: false,
    errorEnabled: true,
    traceEnabled: false,
})

const stubPublication = () => {
    vi.spyOn(Bridge.prototype, 'publish').mockImplementation(function () {
        return true as never
    })
    vi.spyOn(Bridge.prototype, 'unpublish').mockResolvedValue(undefined)
    vi.spyOn(Accessory.prototype, 'publish').mockImplementation(function () {
        return true as never
    })
    vi.spyOn(Accessory.prototype, 'unpublish').mockResolvedValue(undefined)
}

describe('Service2 Node', () => {
    let cleanupUserDir: (() => void) | undefined

    beforeAll(async () => {
        cleanupUserDir = configureNodeRedTestSettings()
        await helper.startServer()
    })

    afterAll(async () => {
        await helper.stopServer()
        cleanupUserDir?.()
    })

    beforeEach(() => {
        vi.stubEnv('NRCHKB_EXPERIMENTAL', 'true')
        stubPublication()
    })

    afterEach(async () => {
        await helper.unload()
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
    })

    const examples = readdirSync('examples', {
        recursive: true,
        encoding: 'utf8',
    }).filter((file) => file.endsWith('.json'))
    it.each(examples)('initializes the HomeKit nodes in %s', async (file) => {
        const flow: (TestFlowNode & { pinCode?: string })[] = JSON.parse(
            readFileSync(join('examples', file), 'utf8')
        )
        const nodes = flow.filter((n) => n.type.startsWith('homekit-'))
        const services = nodes.filter((n) => n.type === 'homekit-service2')
        expect(services.length).toBeGreaterThan(0)
        expect(nodes).toHaveLength(services.length + 1)
        const bridge = nodes.find((n) => n.type === 'homekit-bridge')
        expect(bridge?.pinCode).toMatch(/^\d{4}-\d{4}$/)
        for (const service of services) {
            expect(service.outputMode).toBe('events')
            expect(service.wires).toHaveLength(1)
            for (const target of service.wires?.flat() ?? []) {
                expect(flow.some((n) => n.id === target)).toBe(true)
            }
        }
        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            nodes
        )
        for (const service of services) {
            await waitForService(getServiceNode(service.id))
        }
    })

    it('runs a filtered batch around a real HAP update and reports one aggregate reply', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        const calls: string[] = []
        const plugins = ['before', 'after'].map((pluginName) => {
            const id = 'test-package:' + pluginName
            registerPlugin(
                {
                    id,
                    pluginName,
                    packageName: 'test-package',
                    displayName: pluginName,
                    version: '1.0.0',
                    author: 'NRCHKB',
                    description: 'Command test',
                    capabilities: { commands: true },
                },
                {
                    attach({ runtime, accessory }: NRCHKBPluginAttachContext) {
                        runtime!.register({
                            input(command) {
                                calls.push(pluginName)
                                if (command === 'fail')
                                    throw Error('command failed')
                                return accessory
                                    .getService(Service.Switch)!
                                    .getCharacteristic(Characteristic.On).value
                            },
                        })
                        return accessory.getService(
                            Service.AccessoryInformation
                        )!
                    },
                }
            )
            return { id }
        })
        Object.assign(flow[0], {
            plugins,
            outputs: 2,
            filter: true,
            topic: 'accepted',
        })
        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )
        const node = getServiceNode(serviceId)
        await waitForService(node)
        const error = vi.fn()
        node.error = error
        const output = helper.getNode('h2')
        const replies = vi.fn()
        output.on('input', replies)
        const [before, after] = plugins.map((p) => p.id)
        const batch = {
            [after]: { command: 'read' },
            [before]: { command: 'read', order: -1 },
        }
        const send = (entries: object, topic = 'accepted') =>
            node.receive({
                topic,
                payload: { On: true },
                nrchkb: { plugins: entries },
            })
        send(batch, 'other')
        send({ ...batch, 'test-package:unknown': { command: 'fail' } })
        await vi.waitFor(() => expect(error).toHaveBeenCalledOnce())
        expect(calls).toEqual([])
        expect(replies).not.toHaveBeenCalled()
        const failure = waitForInput<any>(output)
        send({ ...batch, [before]: { command: 'fail', order: -1 } })
        expect((await failure).nrchkb.results).toMatchObject({
            [before]: { success: false, error: 'command failed' },
            [after]: { success: false, skipped: true },
        })
        expect(error).toHaveBeenCalledTimes(2)
        const success = waitForInput<any>(output)
        send(batch)
        expect((await success).nrchkb.results).toEqual({
            [before]: { success: true, data: false },
            [after]: { success: true, data: true },
        })
        expect(calls).toEqual(['before', 'before', 'after'])
        expect(replies).toHaveBeenCalledTimes(2)
    })

    for (const scenario of pluginScenarios)
        it(
            scenario.plugin.id +
                ' round-trips messages, persists on close and disables cleanly',
            async () => {
                const { serviceId, flow } = switchService2BridgeFlow()
                const deploy = async (enabled: boolean) => {
                    Object.assign(flow[0], {
                        plugins: enabled ? [scenario.plugin] : [],
                        outputs: enabled ? 2 : 1,
                    })
                    await helper.load(
                        [nrchkb, homekitBridgeNode, homekitService2Node],
                        structuredClone(flow)
                    )
                    const node = getServiceNode(serviceId)
                    await waitForService(node)
                    return node
                }
                const id = scenario.plugin.id
                const command = async (value: unknown, payload?: object) => {
                    const msg = waitForInput<Record<string, any>>(
                        helper.getNode('h2')
                    )
                    helper.getNode(serviceId).receive({
                        ...(payload && { payload }),
                        history: 'unrelated',
                        topic: 'request',
                        nrchkb: {
                            extra: 42,
                            plugins: { [id]: { command: value } },
                        },
                    })
                    const reply = await msg
                    expect(reply.payload).toEqual(payload)
                    expect(reply).toMatchObject({
                        history: 'unrelated',
                        topic: 'request',
                        nrchkb: { extra: 42 },
                    })
                    expect(reply.nrchkb.plugins).toBeUndefined()
                    expect(reply.nrchkb.results[id].success).toBe(true)
                    return reply.nrchkb.results[id].data
                }
                await deploy(true)
                const events: any[] = []
                helper.getNode('h1').on('input', (msg) => events.push(msg))
                await command(scenario.clearInput)
                const payload = {
                    ...scenario.payload,
                    Context: { source: 'test' },
                }
                expect(
                    await command(scenario.readInput, payload)
                ).toMatchObject(scenario.expected)
                expect(
                    events.some((msg) => msg.hap?.event?.name === 'change')
                ).toBe(true)
                expect(events.every((msg) => !msg.nrchkb)).toBe(true)
                const ordinary = waitForInput<Record<string, any>>(
                    helper.getNode('h1')
                )
                helper
                    .getNode(serviceId)
                    .receive({ history: 'unrelated', payload: { On: false } })
                expect((await ordinary).payload).toMatchObject({ On: false })
                await command(scenario.clearInput)
                expect(await command(scenario.writeInput)).toMatchObject(
                    scenario.writeResult
                )
                await helper.unload()
                await deploy(true)
                expect(await command(scenario.readInput)).toMatchObject(
                    scenario.expected
                )
                await helper.unload()
                const disabled = await deploy(false)
                expect(
                    disabled.accessory.services.some((s: Service) =>
                        s.UUID.startsWith(scenario.service)
                    )
                ).toBe(false)
            }
        )

    describeCommonSwitchServiceBehavior({
        buildFlow: switchService2BridgeFlow,
        expectedType: 'homekit-service2',
        nodes: [nrchkb, homekitBridgeNode, homekitService2Node],
        title: 'shared switch behavior',
    })

    it('should round-trip GET callbacks when useEventCallback is enabled', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].useEventCallback = true

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        const h1 = helper.getNode('h1')
        const onCharacteristic = s1.service.getCharacteristic(Characteristic.On)
        const getCallback = vi.fn()
        const messages: Record<string, any>[] = []
        h1.on('input', (msg) => messages.push(msg))

        const firstMessage = waitForInput<Record<string, any>>(h1)

        const request = onCharacteristic.handleGetRequest().then(getCallback)

        const msg1 = await firstMessage
        const callbackID = msg1.hap.event.context.callbackID

        expect(callbackID).toEqual(expect.any(String))
        expect(getCallback).not.toHaveBeenCalled()

        s1.receive({
            payload: {
                [callbackID]: true,
            },
        })

        await request
        await drainMessages()
        const msg2 = messages.find(
            (msg) => msg.hap.event.name === 'get' && msg.hap.newValue === true
        )!

        expect(getCallback).toHaveBeenCalledExactlyOnceWith(true)
        expect(messages).toHaveLength(3)
        expect(onCharacteristic.value).toBe(true)
        expect(msg2.payload).toMatchObject({ On: true })
        expect(msg2.hap).toMatchObject({
            event: {
                name: 'get',
                context: {
                    key: 'On',
                },
            },
            newValue: true,
        })
    })

    it('emits event-shaped messages by default', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        const h1 = helper.getNode('h1')
        const onCharacteristic = s1.service.getCharacteristic(Characteristic.On)
        const output = waitForInput<Record<string, any>>(h1)

        onCharacteristic.value = true
        await onCharacteristic.handleSetRequest(true)

        const msg = await output

        expect(msg.payload).toMatchObject({ On: true })
        expect(msg.hap).toMatchObject({
            event: {
                name: 'set',
                context: {
                    key: 'On',
                },
            },
            newValue: true,
        })
    })

    it('emits legacy onSet messages when outputMode is legacy', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].outputMode = 'legacy'
        flow[0].outputs = 2

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        const h1 = helper.getNode('h2')
        const onCharacteristic = s1.service.getCharacteristic(Characteristic.On)
        const output = waitForInput<Record<string, any>>(h1)

        onCharacteristic.value = true
        await onCharacteristic.handleSetRequest(true)

        const msg = await output

        expect(msg.payload).toMatchObject({ On: true })
        expect(msg.hap).not.toHaveProperty('event')
        expect(msg.hap).toMatchObject({
            newValue: true,
            reachable: true,
        })
    })

    it('loads migrated Camera service nodes with the embedded camera plugin', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].serviceName = 'Camera'
        flow[0].name = 'Migrated Camera'
        flow[0].outputMode = 'legacy'
        flow[0].outputs = 3
        flow[0].cameraConfigSource = '-f lavfi -i testsrc=s=320x240:r=15'
        flow[0].cameraConfigMaxWidth = 320
        flow[0].cameraConfigMaxHeight = 240
        flow[0].cameraConfigMaxFPS = 15
        flow[0].cameraConfigVideoFilter = 'scale=320:240'
        flow[0].plugins = [
            createAutomaticHomebridgeCameraFfmpegPluginEntry(
                flow[0] as unknown as Record<string, unknown>
            ),
        ]

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1, 15000)

        expect(s1.service.UUID).toBe('00000110-0000-1000-8000-0026BB765291')
        expect(s1.config.serviceName).toBe('Camera')
    }, 15000)

    it('replaces a network camera placeholder and rebinds its linked services and flow listeners', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        const pluginId = 'test-package:delayed-camera'
        let attachContext: NRCHKBPluginAttachContext | undefined
        registerPlugin(
            {
                id: pluginId,
                packageName: 'test-package',
                pluginName: 'delayed-camera',
                displayName: 'Delayed Camera',
                author: 'NRCHKB',
                version: '1.0.0',
                description: 'Test plugin.',
                attachment: 'inline',
                capabilities: { camera: true },
            },
            {
                attach: (context: NRCHKBPluginAttachContext) => {
                    attachContext = context
                    return context.accessory.addService(
                        Service.CameraRTPStreamManagement,
                        'Starting Camera'
                    )
                },
            }
        )
        flow[0].serviceName = 'Camera'
        flow[0].plugins = [{ id: pluginId, config: {} }]
        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )
        const node = getServiceNode(serviceId)
        await waitForService(node)
        const placeholder = node.service
        const motion = node.accessory.addService(Service.MotionSensor, 'Motion')
        placeholder.addLinkedService(motion)
        const oldEndpoints = placeholder.getCharacteristic(
            Characteristic.SetupEndpoints
        )

        const controller = new CameraController({
            delegate: {
                handleSnapshotRequest: vi.fn(),
                prepareStream: vi.fn(),
                handleStreamRequest: vi.fn(),
            },
            streamingOptions: {
                supportedCryptoSuites: [SRTPCryptoSuites.NONE],
                video: {
                    codec: {
                        profiles: [H264Profile.BASELINE],
                        levels: [H264Level.LEVEL3_1],
                    },
                    resolutions: [[320, 240, 15]],
                },
            },
        })
        expect(attachContext?.configureCameraController).toBeTypeOf('function')
        attachContext?.configureCameraController?.(controller)

        expect(node.service).toBe(controller.streamManagements[0].getService())
        expect(node.accessory.services).not.toContain(placeholder)
        expect(node.service.linkedServices).toContain(motion)
        expect(oldEndpoints.listenerCount('set')).toBe(0)
        expect(
            node.service
                .getCharacteristic(Characteristic.SetupEndpoints)
                .listeners('set')
        ).toContain(node.onCharacteristicSet)
    })

    it.each(['bridge', 'standalone'])(
        'replaces a running camera controller on migration and modified-node redeploy on a %s host',
        async (host) => {
            const { serviceId, bridgeId, flow } = switchService2BridgeFlow()
            const legacy = {
                ...flow[0],
                type: 'homekit-service',
                serviceName: 'CameraControl',
                cameraConfigSource: '-f lavfi -i testsrc=s=320x240:r=15',
                cameraConfigVideoProcessor: 'ffmpeg',
                cameraConfigMaxStreams: 1,
            }
            if (host === 'standalone') {
                Object.assign(flow[1], {
                    type: 'homekit-standalone',
                    accessoryCategory: 17,
                })
                Object.assign(legacy, {
                    hostType: '1',
                    accessoryId: bridgeId,
                    bridge: '',
                })
            }
            const doorbellId = `${serviceId}-doorbell`
            const doorbell: TestFlowNode = {
                ...legacy,
                id: doorbellId,
                isParent: false,
                parentService: serviceId,
                name: 'Doorbell',
                serviceName: 'Doorbell',
                wires: [[], []],
            }
            const rest = [doorbell, ...flow.slice(1)]
            await helper.load(
                [
                    nrchkb,
                    homekitBridgeNode,
                    homekitStandaloneNode,
                    homekitServiceNode,
                    homekitService2Node,
                ],
                [legacy, ...rest]
            )
            const original = getServiceNode(serviceId)
            await waitForService(original)
            await waitForService(getServiceNode(doorbellId))
            const { accessory, hostNode } = original
            const migrated = migrateNode({ ...legacy }).node as TestFlowNode
            original.service.updateCharacteristic(Characteristic.Active, false)

            for (const topic of ['migrated', 'redeployed']) {
                const updated: TestFlowNode = { ...migrated, topic }
                await helper.setFlows([updated, ...rest], 'nodes')
                const current = getServiceNode(serviceId)
                await waitForService(current)
                const linked = getServiceNode(doorbellId)
                await waitForService(linked)
                expect(current.hostNode === hostNode).toBe(true)
                expect(current.accessory === accessory).toBe(true)
                if (host === 'bridge') {
                    expect(hostNode.host.bridgedAccessories).toHaveLength(1)
                }
                const streamServices = current.accessory.services.filter(
                    (service) =>
                        service.UUID === Service.CameraRTPStreamManagement.UUID
                )
                expect(streamServices).toHaveLength(1)
                expect(streamServices[0] === current.service).toBe(true)
                expect(current.service.linkedServices).toContain(linked.service)
                expect(
                    current.service.getCharacteristic(Characteristic.Active)
                        .value
                ).toBe(0)
            }
        },
        15000
    )

    it('emits legacy onChange messages when outputMode is legacy', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].outputMode = 'legacy'
        flow[0].outputs = 2

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        const h1 = helper.getNode('h1')
        const onCharacteristic = s1.service.getCharacteristic(Characteristic.On)
        const output = waitForInput<Record<string, any>>(h1)

        onCharacteristic.updateValue(true)

        const msg = await output

        expect(msg.payload).toMatchObject({ On: true })
        expect(msg.hap).not.toHaveProperty('event')
        expect(msg.hap).toMatchObject({
            oldValue: false,
            newValue: true,
            reachable: true,
        })
    })

    it('handles Camera service with undefined plugins', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].serviceName = 'Camera'
        flow[0].name = 'Camera with Undefined Plugins'
        flow[0].outputMode = 'legacy'
        flow[0].outputs = 3
        flow[0].cameraConfigSource = '-f lavfi -i testsrc=s=320x240:r=15'
        flow[0].cameraConfigMaxWidth = 320
        flow[0].cameraConfigMaxHeight = 240
        flow[0].cameraConfigMaxFPS = 15
        flow[0].cameraConfigVideoFilter = 'scale=320:240'
        // plugins is intentionally undefined
        flow[0].plugins = undefined

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1)

        expect(s1.service.UUID).toBe('00000110-0000-1000-8000-0026BB765291')
        expect(s1.config.serviceName).toBe('Camera')
    })

    it('handles Camera service with empty plugins array', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].serviceName = 'Camera'
        flow[0].name = 'Camera with Empty Plugins'
        flow[0].outputMode = 'legacy'
        flow[0].outputs = 3
        flow[0].cameraConfigSource = '-f lavfi -i testsrc=s=320x240:r=15'
        flow[0].cameraConfigMaxWidth = 320
        flow[0].cameraConfigMaxHeight = 240
        flow[0].cameraConfigMaxFPS = 15
        flow[0].cameraConfigVideoFilter = 'scale=320:240'
        // plugins is explicitly empty
        flow[0].plugins = []

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1)

        expect(s1.service.UUID).toBe('00000110-0000-1000-8000-0026BB765291')
        expect(s1.config.serviceName).toBe('Camera')
    })

    it('attaches config-node plugins from service2 plugin slots', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        const order: string[] = []
        flow[0].plugin1 = 'plugin-config-1'
        flow.push({
            id: 'plugin-config-1',
            type: 'fake-nrchkb-plugin',
            name: 'Fake Plugin 1',
        } as never)

        await helper.load(
            [
                nrchkb,
                homekitBridgeNode,
                homekitService2Node,
                createFakePluginNode(order),
            ],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1)

        expect(order).toEqual(['Fake Plugin 1'])
        expect(s1.service.UUID).toBe(Service.Switch.UUID)
    })

    it('passes mirrored UniFi controller references from plugin instances into plugin config', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        const seenConfigs: Array<Record<string, unknown>> = []
        const pluginId = 'test-package:config-node-camera'

        registerPlugin(
            {
                id: pluginId,
                packageName: 'test-package',
                pluginName: 'config-node-camera',
                displayName: 'Config Node Camera',
                author: 'NRCHKB',
                version: '1.0.0',
                description: 'Test plugin.',
                attachment: 'config-node',
                capabilities: {
                    camera: true,
                },
            },
            {
                attach: (
                    context: import('../../plugins/registry/types').NRCHKBPluginAttachContext
                ) => {
                    seenConfigs.push(context.config as Record<string, unknown>)
                    return (
                        context.accessory.getService(Service.Switch) ??
                        context.accessory.addService(
                            Service.Switch,
                            context.serviceInformation.name
                        )
                    )
                },
            }
        )

        flow[0].plugin1 = 'plugin-instance-1'
        flow.push({
            id: 'plugin-instance-1',
            type: 'homekit-plugin-instance',
            name: 'UniFi Camera Plugin',
            pluginId,
            pluginConfig: JSON.stringify({ camera: 'camera-1' }),
            controller: 'unifi-controller-1',
        } as never)

        await helper.load(
            [
                nrchkb,
                homekitBridgeNode,
                homekitService2Node,
                pluginInstanceNode,
            ],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1)

        expect(seenConfigs).toEqual([
            {
                camera: 'camera-1',
                controller: 'unifi-controller-1',
            },
        ])
    })

    it('ignores malformed serialized plugin entries during service startup', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].plugins = '{not-json'

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1)

        expect(s1.service.UUID).toBe(Service.Switch.UUID)
    })

    it('ignores malformed plugin entry objects during service startup', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        flow[0].plugins = JSON.stringify([{ config: { enabled: true } }])

        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )

        const s1 = getServiceNode(serviceId)
        await waitForService(s1)

        expect(s1.service.UUID).toBe(Service.Switch.UUID)
    })
})
