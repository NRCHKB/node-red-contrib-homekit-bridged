import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import path from 'node:path'
import { Characteristic } from '@homebridge/hap-nodejs'
import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import {
    switchService2BridgeFlow,
    switchServiceBridgeFlow,
} from '../test-utils/data'
import { pluginScenarios } from '../test-utils/plugin-scenarios'
import {
    configureNodeRedTestSettings,
    helper,
    waitForInput,
    withTestStorage,
} from '../test-utils/vitest-helper'

const nrchkb = withTestStorage(require('../../../build/nodes/nrchkb'))
const bridge = require('../../../build/nodes/bridge')
const standalone = require('../../../build/nodes/standalone')
const service = require('../../../build/nodes/service')
const service2 = require('../../../build/nodes/service2')
const pluginInstance = require('../../../build/nodes/plugin-instance')
const unifiController = require('../../../build/nodes/unifi-controller')

const http = (port: number, method: string, route: string, body?: object) =>
    new Promise<any>((resolve, reject) => {
        const outgoing = request(
            {
                hostname: '127.0.0.1',
                port,
                path: route,
                method,
                agent: false,
                headers: {
                    'Content-Type': 'application/hap+json',
                    authorization: '031-45-154',
                },
            },
            (response) => {
                let data = ''
                response.on('data', (chunk) => {
                    data += chunk
                })
                response.on('end', () =>
                    resolve({
                        code: response.statusCode,
                        body: data ? JSON.parse(data) : undefined,
                    })
                )
            }
        )
        outgoing.on('error', reject)
        outgoing.setTimeout(5000, () =>
            outgoing.destroy(new Error('HAP request timed out'))
        )
        outgoing.end(body ? JSON.stringify(body) : undefined)
    })

describe('isolated host processes with real HAP sockets', () => {
    let cleanup: () => void
    const directories: string[] = []
    beforeAll(async () => {
        cleanup = configureNodeRedTestSettings()
        await helper.startServer()
    })
    afterAll(async () => {
        await helper.stopServer()
        cleanup()
    })
    afterEach(async () => {
        await helper.unload()
        vi.unstubAllEnvs()
        vi.restoreAllMocks()
        for (const directory of directories.splice(0))
            await rm(directory, { recursive: true, force: true })
    })

    const load = async (
        mode: 'legacy' | 'service2' | 'service2-legacy' | 'standalone',
        callback = false,
        customize?: (flow: any[]) => void,
        extra?: { modules?: any[]; credentials?: Record<string, any> }
    ) => {
        const flow =
            mode === 'legacy'
                ? switchServiceBridgeFlow()
                : switchService2BridgeFlow()
        Object.assign(flow.flow[1], {
            separateProcess: true,
            advertiser: 'ciao',
            bind: '127.0.0.1',
            bindType: 'str',
            port: '',
            pinCode: '03145154',
            allowInsecureRequest: true,
            logLevel: 'disabled',
        })
        if (mode === 'standalone') {
            flow.flow[1].type = 'homekit-standalone'
            Object.assign(flow.flow[1], { accessoryCategory: 8 })
            Object.assign(flow.flow[0], {
                hostType: '1',
                accessoryId: flow.bridgeId,
                bridge: '',
            })
        }
        if (callback) flow.flow[0].useEventCallback = true
        if (mode === 'service2-legacy')
            Object.assign(flow.flow[0], { outputMode: 'legacy', outputs: 2 })
        customize?.(flow.flow)
        await helper.load(
            [
                nrchkb,
                bridge,
                standalone,
                service,
                service2,
                pluginInstance,
                unifiController,
                ...(extra?.modules ?? []),
            ],
            flow.flow,
            extra?.credentials
        )
        const host: any = helper.getNode(flow.bridgeId)
        const node: any = helper.getNode(flow.serviceId)
        if (flow.flow[0].waitForSetupMsg)
            node.receive({
                payload: { nrchkb: { setup: { name: 'Configured Switch' } } },
            })
        if (callback)
            helper.getNode('h1').on('input', (message: any) => {
                const context = message.hap?.event?.context
                if (context?.callbackID)
                    node.receive({
                        payload: {
                            [context.callbackID]:
                                context.key === 'On'
                                    ? true
                                    : message.hap.allChars[context.key],
                        },
                    })
            })
        await vi.waitFor(
            () => {
                expect(host.childProcess?.port).toBeGreaterThan(0)
                expect(node.configured).toBe(true)
            },
            { timeout: 10000 }
        )
        const accessories = (
            await http(host.childProcess.port, 'GET', '/accessories')
        ).body.accessories
        const hapAccessory = accessories.find((accessory: any) =>
            accessory.services.some((service: any) =>
                service.characteristics.some(
                    (characteristic: any) => characteristic.type === '25'
                )
            )
        )
        const on = hapAccessory.services
            .flatMap((service: any) => service.characteristics)
            .find((characteristic: any) => characteristic.type === '25')
        return { host, node, id: `${hapAccessory.aid}.${on.iid}`, flow }
    }

    it('counts only remote requests after a running worker receives rate consent', async () => {
        const { host, node, id } = await load('service2')
        const worker = host.childProcess
        const read = () => http(worker.port, 'GET', '/characteristics?id=' + id)
        const userDir = await mkdtemp(
            path.join(require('node:os').tmpdir(), 'nrchkb-rate-')
        )
        directories.push(userDir)
        const {
            initTelemetryService,
            stopTelemetryService,
        } = require('../../../build/lib/Telemetry')
        const telemetry = initTelemetryService({
            RED: {},
            userDir,
            nrchkbVersion: 'test',
            sendEvent: vi.fn(),
        })
        try {
            await read()
            telemetry.updateConsent({ daily_message_rate: true })
            await worker.rpc('status', { id: node.id })
            node.receive({ payload: { On: true } })
            expect((await read()).code).toBe(200)
            await helper.unload()
            expect(telemetry.getCounters()).toMatchObject({
                hapEvents: 1,
                flowMessages: 1,
            })
        } finally {
            stopTelemetryService()
        }
    })

    for (const scenario of pluginScenarios)
        it.each(['service2', 'standalone', 'service2-legacy'] as const)(
            scenario.plugin.id + ' in isolated %s',
            async (mode) => {
                const { host, node, flow } = await load(mode, false, (flow) => {
                    flow[0].plugins = [scenario.plugin]
                    const index = mode === 'service2-legacy' ? 2 : 1
                    flow[0].outputs = index + 1
                    flow[0].wires[index] = ['results']
                    flow.push({ id: 'results', type: 'helper' })
                })
                const command = (command: unknown) =>
                    host.childProcess.rpc('plugin-command', {
                        pluginId: scenario.plugin.id,
                        id: node.id,
                        command,
                    })
                await command(scenario.clear)
                const error = vi.fn()
                node.error = error
                node.receive({
                    topic: 'invalid target',
                    payload: scenario.payload,
                    nrchkb: {
                        plugins: { 'missing:plugin': { command: true } },
                    },
                })
                await vi.waitFor(() => {
                    expect(error).toHaveBeenCalledWith(
                        expect.stringContaining('missing:plugin'),
                        expect.objectContaining({
                            topic: 'invalid target',
                            nrchkb: {},
                        })
                    )
                })
                expect(await command(scenario.read)).toMatchObject({
                    items: [],
                })
                const output = waitForInput<Record<string, any>>(
                    helper.getNode('results')
                )
                node.receive({
                    payload: scenario.payload,
                    nrchkb: {
                        plugins: {
                            [scenario.plugin.id]: {
                                command: scenario.readInput,
                            },
                        },
                    },
                })
                const reply = await output
                expect(reply.payload).toEqual(scenario.payload)
                expect(reply.nrchkb.plugins).toBeUndefined()
                expect(reply.nrchkb.results[scenario.plugin.id]).toMatchObject({
                    success: true,
                    data: scenario.expected,
                })
                await vi.waitFor(async () => {
                    expect(await command(scenario.read)).toMatchObject(
                        scenario.expectedAdmin
                    )
                })
                const result = await http(
                    host.childProcess.port,
                    'GET',
                    '/accessories'
                )
                expect(JSON.stringify(result.body)).toContain(scenario.service)
                const pid = host.childProcess.pid
                flow.flow[0].topic = 'plugin-redeploy'
                await helper.setFlows(flow.flow, 'nodes')
                await vi.waitFor(
                    async () => {
                        expect(
                            (helper.getNode(flow.serviceId) as any).configured
                        ).toBe(true)
                        expect(await command(scenario.read)).toMatchObject(
                            scenario.expectedAdmin
                        )
                    },
                    { timeout: 5000 }
                )
                expect(host.childProcess.pid).toBe(pid)
                await command(scenario.clear)
            },
            15000
        )

    it.each(['legacy', 'service2', 'service2-legacy', 'standalone'] as const)(
        'runs %s handlers in a child and round-trips real HomeKit writes and flow input',
        async (mode) => {
            const f = await load(mode)
            expect(f.host.childProcess.pid).not.toBe(process.pid)
            expect(f.host.host._server).toBeUndefined()
            const output: any[] = []
            helper
                .getNode(mode.endsWith('legacy') ? 'h2' : 'h1')
                .on('input', (message) => output.push(message))
            const [aid, iid] = f.id.split('.').map(Number)
            const response = await http(
                f.host.childProcess.port,
                'PUT',
                '/characteristics',
                { characteristics: [{ aid, iid, value: true }] }
            )
            expect([204, 207]).toContain(response.code)
            await vi.waitFor(() =>
                expect(
                    output.some((message) => message.payload.On === true)
                ).toBe(true)
            )
            f.node.receive({ payload: { On: false } })
            await vi.waitFor(async () => {
                const value = await http(
                    f.host.childProcess.port,
                    'GET',
                    `/characteristics?id=${f.id}`
                )
                expect(value.body.characteristics[0].value).toBe(0)
            })
        }
    )

    it.each(['restore', 'default', 'wait'])(
        'honors %s when recovering a child with stale serialized values',
        async (startup) => {
            const f = await load('service2', false, (flow) => {
                flow[0].characteristicProperties = JSON.stringify({
                    On: { _nrchkb: { startup, defaultValue: false } },
                })
            })
            const read = async () =>
                (
                    await http(
                        f.host.childProcess.port,
                        'GET',
                        '/characteristics?id=' + f.id
                    )
                ).body.characteristics[0]
            if (startup === 'wait') expect((await read()).status).toBe(-70402)
            f.node.receive({ payload: { On: true } })
            await vi.waitFor(async () => expect((await read()).value).toBe(1))
            const pid = f.host.childProcess.pid
            process.kill(pid, 'SIGKILL')
            await vi.waitFor(
                () => {
                    expect(f.host.childProcess.pid).not.toBe(pid)
                    expect(f.host.childProcess.port).toBeGreaterThan(0)
                    expect(f.node.configured).toBe(true)
                },
                { timeout: 10000 }
            )
            if (startup === 'wait') expect((await read()).status).toBe(-70402)
            else
                expect((await read()).value).toBe(startup === 'restore' ? 1 : 0)
        }
    )
    it('keeps Service2 GET callback IDs and messages intact across IPC', async () => {
        const f = await load('service2', true)
        const response = await http(
            f.host.childProcess.port,
            'GET',
            `/characteristics?id=${f.id}`
        )
        expect(response.body.characteristics[0].value).toBe(1)
    })

    it('restarts a crashed child with the same accessory identity and cached state', async () => {
        const f = await load('service2', false, (flow) => {
            flow.push({
                ...flow[1],
                id: '0123456789abcdef',
                bridgeName: 'Other bridge',
            })
            flow.push({
                ...flow[0],
                id: 'other-service',
                bridge: '0123456789abcdef',
                name: 'Other switch',
                wires: [],
            })
        })
        const other: any = helper.getNode('0123456789abcdef')
        await vi.waitFor(() =>
            expect(other.childProcess.port).toBeGreaterThan(0)
        )
        const otherPid = other.childProcess.pid
        f.node.receive({ payload: { On: true } })
        await vi.waitFor(() =>
            expect(
                f.node.service.getCharacteristic(Characteristic.On).value
            ).toBe(true)
        )
        const identity = f.node.accessory.UUID
        const pid = f.host.childProcess.pid
        process.kill(pid, 'SIGKILL')
        await vi.waitFor(
            () => {
                expect(f.host.childProcess.pid).not.toBe(pid)
                expect(f.host.childProcess.port).toBeGreaterThan(0)
                expect(f.node.configured).toBe(true)
            },
            { timeout: 10000 }
        )
        expect(f.node.accessory.UUID).toBe(identity)
        expect(other.childProcess.pid).toBe(otherPid)
        expect(
            (await http(other.childProcess.port, 'GET', '/accessories')).code
        ).toBe(200)
        const response = await http(
            f.host.childProcess.port,
            'GET',
            `/characteristics?id=${f.id}`
        )
        expect(response.body.characteristics[0].value).toBe(1)
    })

    it('serves cached HAP reads while the parent event loop is blocked', async () => {
        const f = await load('service2')
        const client = spawn(
            process.execPath,
            [
                '-e',
                `
            const http = require('node:http');
            console.log('ready');
            setTimeout(() => {
                const start = performance.now();
                http.get({ hostname: '127.0.0.1', port: ${f.host.childProcess.port}, path: '/characteristics?id=${f.id}', agent: false }, res => {
                    let body = ''; res.on('data', data => body += data);
                    res.on('end', () => console.log(JSON.stringify({ duration: performance.now()-start, code: res.statusCode, body: JSON.parse(body) })));
                }).on('error', error => { console.error(error.message); process.exitCode = 1 });
            }, 100);
        `,
            ],
            { windowsHide: true }
        )
        let output = ''
        let blocked = false
        const exited = new Promise<number | null>((resolve) =>
            client.on('close', resolve)
        )
        client.stdout.on('data', (chunk) => {
            output += chunk
            if (!blocked && output.includes('ready')) {
                blocked = true
                const until = performance.now() + 500
                while (performance.now() < until) {
                    /* parent-only contention */
                }
            }
        })
        expect(await exited).toBe(0)
        const result = JSON.parse(output.trim().split('\n').at(-1)!)
        expect(result.code).toBe(200)
        expect(result.body.characteristics[0].value).toBe(0)
        expect(result.duration).toBeLessThan(250)
    })

    it('preserves accepted setup configuration when a child restarts', async () => {
        const f = await load('service2', false, (flow) => {
            flow[0].waitForSetupMsg = true
        })
        const identity = f.node.accessory.UUID
        for (let attempt = 0; attempt < 2; attempt++) {
            const pid = f.host.childProcess.pid
            process.kill(pid, 'SIGKILL')
            await vi.waitFor(
                () => {
                    expect(f.host.childProcess.pid).not.toBe(pid)
                    expect(f.host.childProcess.port).toBeGreaterThan(0)
                    expect(f.node.configured).toBe(true)
                },
                { timeout: 10000 }
            )
            expect(f.node.accessory.UUID).toBe(identity)
        }
    }, 15000)

    it('switches a host back to the parent with the same HAP identity and numeric IDs', async () => {
        const f = await load('service2')
        const identity = f.node.accessory.UUID
        const username = f.host.bridgeUsername
        await f.host.childProcess.close(false)
        await helper.unload()
        Object.assign(f.flow.flow[1], { separateProcess: false })
        await helper.load([nrchkb, bridge, service2], f.flow.flow)
        const host: any = helper.getNode(f.flow.bridgeId)
        const node: any = helper.getNode(f.flow.serviceId)
        await vi.waitFor(() => expect(host.published).toBe(true))
        const port = host.host._server.httpServer.tcpServer.address().port
        const response = await http(port, 'GET', `/characteristics?id=${f.id}`)
        expect(response.body.characteristics[0].value).toBe(0)
        expect(node.accessory.UUID).toBe(identity)
        expect(host.bridgeUsername).toBe(username)
    })

    it('replaces service handlers in a running child without duplicate outputs', async () => {
        const f = await load('service2')
        f.node.receive({ payload: { On: true } })
        await vi.waitFor(() =>
            expect(
                f.node.service.getCharacteristic(Characteristic.On).value
            ).toBe(true)
        )
        const oldService = f.node.service
        const pid = f.host.childProcess.pid
        await f.host.childProcess.rpc('remove', {
            id: f.node.id,
            removed: false,
        })
        await f.host.childProcess.rpc('add', {
            definition: {
                config: { ...f.node.config, id: f.node.id, type: f.node.type },
            },
            dependencies: [],
        })
        await vi.waitFor(() => expect(f.node.service).not.toBe(oldService))
        const outputs: any[] = []
        helper.getNode('h1').on('input', (message) => outputs.push(message))
        const [aid, iid] = f.id.split('.').map(Number)
        await http(f.host.childProcess.port, 'PUT', '/characteristics', {
            characteristics: [{ aid, iid, value: true }],
        })
        await vi.waitFor(() =>
            expect(
                outputs.filter((message) => message.hap?.event?.name === 'set')
            ).toHaveLength(1)
        )
        expect(f.host.childProcess.pid).toBe(pid)
    })

    it('preserves linked service ownership and routes its input through the same worker', async () => {
        const f = await load('service2', false, (flow) => {
            flow.push({
                ...flow[0],
                id: 'linked-service',
                isParent: false,
                parentService: flow[0].id,
                serviceName: 'Outlet',
                name: 'Linked outlet',
                wires: [],
            })
        })
        const linked: any = helper.getNode('linked-service')
        await vi.waitFor(() => expect(linked.configured).toBe(true))
        expect(linked.accessory.UUID).toBe(f.node.accessory.UUID)
        linked.receive({ payload: { On: true } })
        await vi.waitFor(async () => {
            const snapshot = await f.host.childProcess.rpc('status', {
                id: linked.id,
            })
            expect(
                snapshot.characteristics.find(
                    (characteristic: any) =>
                        characteristic.UUID === Characteristic.On.UUID
                ).value
            ).toBe(true)
        })
    })

    it.each(['startup', 'partial deploy'])(
        'loads a plugin factory on %s with only its referenced credential config',
        async (mode) => {
            const directory = await mkdtemp(
                path.join(
                    process.cwd(),
                    'node_modules',
                    'nrchkb-worker-fixture-'
                )
            )
            directories.push(directory)
            const packageName = path.basename(directory)
            const pluginId = `${packageName}:fixture`
            const metadata = {
                id: pluginId,
                packageName,
                pluginName: 'fixture',
                displayName: 'Fixture',
                author: 'Test',
                version: '1.0.0',
                description: 'Worker isolation test',
                capabilities: {},
                attachment: 'config-node',
            }
            await writeFile(
                path.join(directory, 'package.json'),
                JSON.stringify({
                    name: packageName,
                    version: '1.0.0',
                    'node-red': { plugins: { fixture: 'plugin.cjs' } },
                })
            )
            await writeFile(
                path.join(directory, 'plugin.cjs'),
                `
            const { Service, Characteristic } = require('@homebridge/hap-nodejs');
            let registrations = 0;
            module.exports = RED => {
                if (++registrations > 1) throw new Error('Plugin registered twice');
                RED.plugins.registerPlugin(${JSON.stringify(packageName)}, {
                type: 'nrchkb-homekit-plugin', metadata: ${JSON.stringify(metadata)},
                factory: { attach(context) {
                    const controller = context.RED.nodes.getNode(context.config.controller);
                    if (controller.credentials.username !== 'fixture-user' || controller.credentials.password !== 'fixture-password') throw new Error('Fixture credentials missing');
                    const name = 'Fixture for ' + context.serviceInformation.name;
                    const subtype = context.serviceInformation.UUID + ':fixture';
                    const service = context.accessory.getServiceById(Service.Switch, subtype)
                        ?? context.accessory.addService(Service.Switch, name, subtype);
                    service.setCharacteristic(Characteristic.Name, name);
                    service.getCharacteristic(Characteristic.On).value = process.pid !== context.config.parentPid;
                    return service;
                } }
            }); };
        `
            )
            const registration = require(path.join(directory, 'plugin.cjs'))
            // The Node-RED helper deliberately no-ops plugin registration. Supply
            // its missing registry surface; the child still loads the real module.
            const registry = (RED: any) => {
                const definitions: any[] = []
                registration({
                    ...RED,
                    plugins: {
                        registerPlugin: (_id: string, definition: any) =>
                            definitions.push({
                                ...definition,
                                path: directory,
                            }),
                    },
                })
                vi.spyOn(RED.plugins, 'getByType').mockImplementation(
                    () => definitions
                )
            }
            const initialName = 'Initial Switch'
            const f = await load(
                'service2',
                false,
                (flow) => {
                    flow[0].name = initialName
                    if (mode === 'startup') flow[0].plugin1 = 'fixture-plugin'
                    flow.push({
                        id: 'fixture-plugin',
                        type: 'homekit-plugin-instance',
                        pluginId,
                        controller: 'fixture-controller',
                        pluginConfig: JSON.stringify({
                            parentPid: process.pid,
                        }),
                    })
                    flow.push({
                        id: 'fixture-controller',
                        type: 'homekit-unifi-controller',
                        address: '127.0.0.1',
                    })
                },
                {
                    modules: [registry],
                    credentials: {
                        'fixture-controller': {
                            username: 'fixture-user',
                            password: 'fixture-password',
                        },
                    },
                }
            )
            const expectFixture = async (name: string) => {
                const response = await http(
                    f.host.childProcess.port,
                    'GET',
                    '/accessories'
                )
                const fixture = response.body.accessories
                    .flatMap((accessory: any) => accessory.services)
                    .find((service: any) =>
                        service.characteristics.some(
                            (characteristic: any) =>
                                characteristic.type === '23' &&
                                characteristic.value === `Fixture for ${name}`
                        )
                    )
                expect(
                    fixture?.characteristics.find(
                        (characteristic: any) => characteristic.type === '25'
                    )?.value
                ).toBe(1)
            }
            if (mode === 'partial deploy') {
                const pid = f.host.childProcess.pid
                for (const name of [
                    'First plugin deploy',
                    'Second plugin deploy',
                ]) {
                    f.flow.flow[0].plugin1 = 'fixture-plugin'
                    f.flow.flow[0].name = name
                    await helper.setFlows(f.flow.flow, 'nodes', {
                        'fixture-controller': {
                            username: 'fixture-user',
                            password: 'fixture-password',
                        },
                    })
                    const node: any = helper.getNode(f.flow.serviceId)
                    await vi.waitFor(
                        async () => {
                            expect(node.configured).toBe(true)
                            await expectFixture(name)
                        },
                        { timeout: 5000 }
                    )
                    expect(
                        (helper.getNode(f.flow.bridgeId) as any).childProcess
                            .pid
                    ).toBe(pid)
                }
                return
            }
            await expectFixture(initialName)
        },
        15000
    )
})
