import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loggerSetup } from '@nrchkb/logger'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { version } from '../../../package.json'
import EveCharacteristics from '../../lib/hap/eve-app/EveCharacteristics'
import type { PluginRuntime } from '../../plugins/registry/types'
import {
    accessoryCategoriesResponse,
    serviceTypesResponse,
} from '../test-utils/data'

const APIFactory = require('../../../build/lib/api')
const API = APIFactory()
const buildStorage = require('../../../build/lib/Storage')

type RouteHandler = (
    _req: unknown,
    res: {
        body?: unknown
        headers: Record<string, string>
        json: (body: unknown) => void
        sendStatus: (status: number) => void
        setHeader: (key: string, value: string) => void
        status: (status: number) => {
            json: (body: unknown) => void
        }
        statusCode?: number
    }
) => void | Promise<void>

type RouteHarness = {
    RED: {
        auth: {
            needsPermission: () => (
                _req: unknown,
                _res: unknown,
                next: () => void
            ) => void
        }
        httpAdmin: {
            get: (
                route: string,
                _permission: unknown,
                handler: RouteHandler
            ) => void
            post: (
                route: string,
                _permission: unknown,
                handler: RouteHandler
            ) => void
        }
        nodes: {
            eachNode: (
                visit: (node: { id: string; type: string }) => void
            ) => void
            getNode: (id: string) => unknown
        }
    }
    routes: {
        get: Map<string, RouteHandler>
        post: Map<string, RouteHandler>
    }
}

const createResponse = () => {
    const response: {
        body?: unknown
        headers: Record<string, string>
        json: (body: unknown) => void
        sendStatus: (status: number) => void
        setHeader: (key: string, value: string) => void
        status: (status: number) => {
            json: (body: unknown) => void
        }
        statusCode?: number
    } = {
        headers: {},
        json(body: unknown) {
            response.body = body
        },
        sendStatus(status: number) {
            response.statusCode = status
        },
        setHeader(key: string, value: string) {
            response.headers[key] = value
        },
        status(status: number) {
            response.statusCode = status
            return {
                json(body: unknown) {
                    response.body = body
                },
            }
        },
    }

    return response
}

const createRouteHarness = (
    nodesById: Record<string, unknown> = {}
): RouteHarness => {
    const routes = {
        get: new Map<string, RouteHandler>(),
        post: new Map<string, RouteHandler>(),
    }

    return {
        RED: {
            auth: {
                needsPermission:
                    () => (_req: unknown, _res: unknown, next: () => void) =>
                        next(),
            },
            httpAdmin: {
                get: (
                    route: string,
                    _permission: unknown,
                    handler: RouteHandler
                ) => {
                    routes.get.set(route, handler)
                },
                post: (
                    route: string,
                    _permission: unknown,
                    handler: RouteHandler
                ) => {
                    routes.post.set(route, handler)
                },
            },
            nodes: {
                eachNode: () => undefined,
                getNode: (id: string) => nodesById[id],
            },
        },
        routes,
    }
}

const invokeRoute = async (route: RouteHandler | undefined, req: unknown) => {
    expect(route).toBeDefined()
    const response = createResponse()
    await route?.(req, response)
    return response
}

loggerSetup({
    debugEnabled: true,
    errorEnabled: true,
    traceEnabled: false,
})

describe('api', () => {
    it('rejects a stale consent revision and previews without changing approval', async () => {
        const { RED, routes } = createRouteHarness()
        const userDir = mkdtempSync(join(tmpdir(), 'nrchkb-consent-'))
        const publish = vi.fn()
        Object.assign(RED, { settings: { userDir }, comms: { publish } })
        const {
            registerTelemetry,
        } = require('../../../build/lib/api/Telemetry')
        const { stopTelemetryService } = require('../../../build/lib/Telemetry')
        try {
            const telemetry = registerTelemetry({
                RED,
                version: 'test',
                log: { debug: vi.fn() },
            })
            const route = routes.post.get('/nrchkb/telemetry/consent')
            await invokeRoute(route, {
                body: { expectedRevision: 0, scopes: { nrchkb_version: true } },
            })
            const response = await invokeRoute(route, {
                body: { expectedRevision: 0, scopes: {} },
            })
            expect(response.statusCode).toBe(409)
            expect(response.body).toMatchObject({
                revision: 1,
                scopes: { nrchkb_version: true },
            })
            expect(publish).toHaveBeenCalledOnce()
            const preview = await invokeRoute(
                routes.post.get('/nrchkb/telemetry/preview'),
                { body: { scopes: { usage_counts: true } } }
            )
            expect(preview.body).toMatchObject({ properties: { nodes: {} } })
            expect(telemetry.getState().scopes.usage_counts).toBe(false)
        } finally {
            stopTelemetryService()
            rmSync(userDir, { recursive: true, force: true })
        }
    })

    beforeEach(() => vi.stubEnv('NRCHKB_EXPERIMENTAL', 'true'))
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
    })

    it.each([
        ['1.2.3', '1.2.3'],
        ['2.0.0-dev.13', '0.200.13'],
        ['2.0.0-dev.14', '0.200.14'],
        ['2.0.0-dev.15', '0.200.15'],
        ['1.7.12-dev.4', '0.1712.4'],
        ['2.0.0-beta.1', '2.0.0'],
        ['2.0.0-rc.2', '2.0.0'],
        ['', '0.0.0'],
        ['invalid', '0.0.0'],
        ['1.2', '0.0.0'],
    ])('converts version %s to %s', (input, expected) => {
        expect(API.stringifyVersion(input)).toBe(expected)
    })

    it.each(['true', 'false', undefined])(
        'isolates experimental mode %s',
        async (value) => {
            vi.stubEnv('NRCHKB_EXPERIMENTAL', value)
            const { RED, routes } = createRouteHarness()
            APIFactory(RED as never).init()
            const response = await invokeRoute(
                routes.get.get('/nrchkb/info'),
                {}
            )
            expect(response.body).toHaveProperty(
                'experimental',
                value === 'true'
            )
        }
    )

    it('registers service, info, advertiser, accessory, and custom-characteristics routes', async () => {
        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const serviceResponse = await invokeRoute(
            routes.get.get('/nrchkb/service/types'),
            {}
        )

        expect(serviceResponse.headers['Content-Type']).toBe('application/json')
        expect(serviceResponse.body).toHaveProperty('Switch')
        expect(
            (serviceResponse.body as Record<string, unknown>).Switch
        ).toMatchObject({ displayName: 'Switch' })
        expect(
            (serviceResponse.body as Record<string, unknown>).CameraControl
        ).toMatchObject({ nrchkbHiddenInService2: true })

        const infoResponse = await invokeRoute(
            routes.get.get('/nrchkb/info'),
            {}
        )
        expect(infoResponse.body).toEqual({
            experimental: true,
            version: api.stringifyVersion(version),
        })

        const advertiserResponse = await invokeRoute(
            routes.get.get('/nrchkb/advertiser/recommendation'),
            {}
        )
        expect(advertiserResponse.headers['Content-Type']).toBe(
            'application/json'
        )
        expect(advertiserResponse.body).toMatchObject({
            detected: expect.objectContaining({
                platform: expect.any(String),
            }),
            reason: expect.any(String),
            recommended: expect.any(String),
            title: expect.any(String),
        })

        expect(routes.get.get('/nrchkb/bridge/:id/pairing')).toBeDefined()

        const accessoryResponse = await invokeRoute(
            routes.get.get('/nrchkb/accessory/categories'),
            {}
        )
        expect(accessoryResponse.body).toEqual(accessoryCategoriesResponse)

        const customConfigGet = await invokeRoute(
            routes.get.get('/nrchkb/config'),
            {}
        )
        expect(customConfigGet.body).toHaveProperty('customCharacteristics')
    })

    it('routes plugin management to the deployed instance or its worker', async () => {
        const local = {}
        const runtime: PluginRuntime =
            require('../../../build/plugins/runtime').pluginRuntime(
                local,
                {},
                'fixture'
            )
        const command = vi.fn().mockResolvedValue({ count: 2 })
        runtime.register({ admin: command })
        const rpc = vi.fn().mockResolvedValue({ count: 3 })
        const { RED, routes } = createRouteHarness({
            local,
            worker: { id: 'worker', hostNode: { childProcess: { rpc } } },
        })
        APIFactory(RED as never).init()
        const request = (id: string) =>
            invokeRoute(
                routes.post.get('/nrchkb/plugins/:id/:pluginId/command'),
                {
                    params: { id, pluginId: 'fixture' },
                    body: { stats: true },
                }
            )
        expect((await request('local')).body).toEqual({ count: 2 })
        expect((await request('worker')).body).toEqual({ count: 3 })
        expect(rpc).toHaveBeenCalledWith('plugin-command', {
            pluginId: 'fixture',
            id: 'worker',
            command: { stats: true },
        })
        expect((await request('absent')).statusCode).toBe(400)
    })

    it('migrates one node through the migration API', async () => {
        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(
            routes.post.get('/nrchkb/migration/node'),
            {
                body: {
                    id: 'camera-1',
                    type: 'homekit-service',
                    serviceName: 'CameraControl',
                    name: 'Front Camera',
                    cameraConfigSource: '-re -i rtsp://camera/live',
                    cameraConfigVideoProcessor: '/opt/Camera Tools/bin/ffmpeg',
                    wires: [['change'], ['set'], ['snapshot']],
                },
            }
        )

        expect(response.body).toMatchObject({
            migrated: true,
            cameraMigrated: true,
            node: {
                id: 'camera-1',
                type: 'homekit-service2',
                serviceName: 'Camera',
                outputMode: 'legacy',
                useEventCallback: false,
                outputs: 3,
                plugins: [
                    {
                        id: 'node-red-contrib-homekit-bridged:homebridge-camera-ffmpeg',
                        automatic: true,
                        config: {
                            videoProcessor: '/opt/Camera Tools/bin/ffmpeg',
                        },
                    },
                ],
                wires: [['change'], ['set'], ['snapshot']],
            },
        })
    })

    it('migrates a flow through the migration API', async () => {
        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(
            routes.post.get('/nrchkb/migration/flow'),
            {
                body: [
                    {
                        id: 'service-1',
                        type: 'homekit-service',
                        serviceName: 'Switch',
                    },
                    {
                        id: 'debug-1',
                        type: 'debug',
                    },
                ],
            }
        )

        expect(response.body).toMatchObject({
            migrated: 1,
            cameraMigrated: 0,
            skipped: 1,
            nodes: [
                {
                    id: 'service-1',
                    type: 'homekit-service2',
                    outputMode: 'legacy',
                    useEventCallback: false,
                    outputs: 2,
                },
                {
                    id: 'debug-1',
                    type: 'debug',
                },
            ],
        })
    })

    it('Service API', async () => {
        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(
            routes.get.get('/nrchkb/service/types'),
            {}
        )
        expect(response.body).toMatchObject(serviceTypesResponse)
    })

    describe('stringifyVersion', () => {
        it('release', () => {
            const input = '1.2.3'
            const expected = '1.2.3'
            const result = API.stringifyVersion(input)
            expect(result).toBe(expected)
        })

        it('dev', () => {
            const input = '1.2.3-dev.45'
            const expected = '0.123.45'
            const result = API.stringifyVersion(input)
            expect(result).toBe(expected)
        })
    })

    it('NRCHKB Info API', async () => {
        const { RED, routes } = createRouteHarness()
        const api = APIFactory(RED as never)
        api.init()
        const xyzVersion = API.stringifyVersion(version)

        const response = await invokeRoute(routes.get.get('/nrchkb/info'), {})

        expect(response.body).toStrictEqual({
            experimental: true,
            version: xyzVersion,
        })
    })

    describe('Bridge Pairing API', () => {
        const routeRequest = (id: string) => ({
            params: { id },
        })

        const createBridgeNode = (
            overrides: Partial<Record<string, unknown>> = {}
        ) => ({
            config: {
                bridgeName: 'Example Bridge',
                pinCode: '1234-5678',
            },
            host: {
                _accessoryInfo: {
                    paired: vi.fn(() => false),
                },
                setupURI: vi.fn(() => 'X-HM://123456789ABCD'),
            },
            paired: false,
            published: true,
            type: 'homekit-bridge',
            ...overrides,
        })

        it.each(['homekit-bridge', 'homekit-standalone'])(
            'returns pairing data for a digits-only PIN on %s',
            async (type) => {
                const bridge = createBridgeNode({
                    config: {
                        bridgeName: 'Example Bridge',
                        pinCode: '03145154',
                    },
                    type,
                })
                const { RED, routes } = createRouteHarness({ bridge1: bridge })
                APIFactory(RED as never).init()
                const response = await invokeRoute(
                    routes.get.get('/nrchkb/bridge/:id/pairing'),
                    routeRequest('bridge1')
                )
                expect(response.statusCode).toBeUndefined()
                expect(response.body).toMatchObject({
                    formattedPinCode: { top: '0314', bottom: '5154' },
                    qrCodeDataUrl: expect.stringMatching(
                        /^data:image\/svg\+xml/
                    ),
                    status: 'unpaired',
                })
            }
        )

        it.each(['', '1234567', 'x0314-5154x'])(
            'returns a controlled error for invalid PIN %s',
            async (pinCode) => {
                const bridge = createBridgeNode({
                    config: { bridgeName: 'Example Bridge', pinCode },
                })
                const { RED, routes } = createRouteHarness({ bridge1: bridge })
                APIFactory(RED as never).init()
                const response = await invokeRoute(
                    routes.get.get('/nrchkb/bridge/:id/pairing'),
                    routeRequest('bridge1')
                )
                expect(response.statusCode).toBe(400)
                expect(response.body).toMatchObject({
                    error: 'Invalid HomeKit PIN. Use 8 digits, XXXX-XXXX, or XXX-XX-XXX.',
                    status: 'invalid-pin',
                })
                expect(bridge.host.setupURI).not.toHaveBeenCalled()
            }
        )

        it('returns QR data for an unpaired published bridge', async () => {
            const bridge = createBridgeNode()
            const { RED, routes } = createRouteHarness({
                bridge1: bridge,
            })
            const api = APIFactory(RED as never)
            api.init()

            const response = await invokeRoute(
                routes.get.get('/nrchkb/bridge/:id/pairing'),
                routeRequest('bridge1')
            )

            expect(response.statusCode).toBeUndefined()
            expect(response.body).toMatchObject({
                bridgeName: 'Example Bridge',
                formattedPinCode: {
                    bottom: '5678',
                    top: '1234',
                },
                paired: false,
                pinCode: '1234-5678',
                published: true,
                setupUri: 'X-HM://123456789ABCD',
                status: 'unpaired',
            })
            expect(
                (response.body as { qrCodeDataUrl: string }).qrCodeDataUrl
            ).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
        })

        it('returns QR data for an unpaired published standalone accessory', async () => {
            const accessory = createBridgeNode({
                config: {
                    bridgeName: 'Standalone Accessory',
                    pinCode: '8413-1633',
                },
                type: 'homekit-standalone',
            })
            const { RED, routes } = createRouteHarness({
                accessory1: accessory,
            })
            const api = APIFactory(RED as never)
            api.init()

            const response = await invokeRoute(
                routes.get.get('/nrchkb/bridge/:id/pairing'),
                routeRequest('accessory1')
            )

            expect(response.statusCode).toBeUndefined()
            expect(response.body).toMatchObject({
                bridgeName: 'Standalone Accessory',
                formattedPinCode: {
                    bottom: '1633',
                    top: '8413',
                },
                paired: false,
                pinCode: '8413-1633',
                published: true,
                setupUri: 'X-HM://123456789ABCD',
                status: 'unpaired',
            })
            expect(
                (response.body as { qrCodeDataUrl: string }).qrCodeDataUrl
            ).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
        })

        it('suppresses QR data for a paired bridge', async () => {
            const setupURI = vi.fn(() => 'X-HM://123456789ABCD')
            const bridge = createBridgeNode({
                host: {
                    _accessoryInfo: {
                        paired: vi.fn(() => true),
                    },
                    setupURI,
                },
            })
            const { RED, routes } = createRouteHarness({
                bridge1: bridge,
            })
            const api = APIFactory(RED as never)
            api.init()

            const response = await invokeRoute(
                routes.get.get('/nrchkb/bridge/:id/pairing'),
                routeRequest('bridge1')
            )

            expect(response.body).toMatchObject({
                paired: true,
                published: true,
                status: 'paired',
            })
            expect(response.body).not.toHaveProperty('qrCodeDataUrl')
            expect(setupURI).not.toHaveBeenCalled()
        })

        it('returns deploy-first state for an unpublished bridge', async () => {
            const bridge = createBridgeNode({
                published: false,
            })
            const { RED, routes } = createRouteHarness({
                bridge1: bridge,
            })
            const api = APIFactory(RED as never)
            api.init()

            const response = await invokeRoute(
                routes.get.get('/nrchkb/bridge/:id/pairing'),
                routeRequest('bridge1')
            )

            expect(response.statusCode).toBeUndefined()
            expect(response.body).not.toHaveProperty('qrCodeDataUrl')
            expect(response.body).not.toHaveProperty('setupUri')
            expect(response.body).toMatchObject({
                paired: false,
                published: false,
                status: 'unpublished',
            })
        })

        it('returns 404 for a missing bridge', async () => {
            const { RED, routes } = createRouteHarness()
            const api = APIFactory(RED as never)
            api.init()

            const response = await invokeRoute(
                routes.get.get('/nrchkb/bridge/:id/pairing'),
                routeRequest('missing')
            )

            expect(response.statusCode).toBe(404)
            expect(response.body).toMatchObject({
                error: 'Pairing host not found.',
                paired: false,
                published: false,
            })
        })
    })

    it('Advertiser Recommendation API', async () => {
        const { RED, routes } = createRouteHarness()
        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(
            routes.get.get('/nrchkb/advertiser/recommendation'),
            {}
        )

        expect(response.body).toMatchObject({
            caveats: expect.any(Array),
            detected: expect.objectContaining({
                avahiAvailable: expect.any(Boolean),
                container: expect.any(Boolean),
                dbusAvailable: expect.any(Boolean),
                platform: expect.any(String),
                resolvedAvailable: expect.any(Boolean),
            }),
            reason: expect.any(String),
            recommended: expect.stringMatching(
                /^(avahi|ciao|resolved|bonjour-hap)$/
            ),
            title: expect.any(String),
        })
    })

    it('Accessory API', async () => {
        const { RED, routes } = createRouteHarness()
        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(
            routes.get.get('/nrchkb/accessory/categories'),
            {}
        )

        expect(response.body).toStrictEqual(accessoryCategoriesResponse)
    })

    it('falls back to bundled custom characteristics when storage returns a non-array', async () => {
        vi.spyOn(
            buildStorage.Storage,
            'loadCustomCharacteristics'
        ).mockResolvedValueOnce({
            invalid: true,
        } as never)

        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(routes.get.get('/nrchkb/config'), {})

        expect(response.body).toHaveProperty(
            'customCharacteristics',
            EveCharacteristics
        )
    })

    it('falls back to bundled custom characteristics when storage throws', async () => {
        vi.spyOn(
            buildStorage.Storage,
            'loadCustomCharacteristics'
        ).mockRejectedValueOnce(new Error('boom'))

        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const response = await invokeRoute(routes.get.get('/nrchkb/config'), {})

        expect(response.body).toHaveProperty(
            'customCharacteristics',
            EveCharacteristics
        )
    })

    it.each([false, true])(
        'refreshes child hosts and service listeners when Node-RED is ready (initially ready: %s)',
        async (initiallyReady) => {
            vi.useFakeTimers()
            vi.spyOn(
                buildStorage.Storage,
                'loadCustomCharacteristics'
            ).mockResolvedValue([
                {
                    name: 'Race Test',
                    UUID: 'A2C5E7B1-9C8D-4F4C-9C5E-000000000099',
                },
            ])
            const refreshCharacteristics = vi.fn()
            const characteristic = {
                setProps: vi.fn().mockReturnThis(),
                removeListener: vi.fn(),
                on: vi.fn(),
            }
            const service = {
                characteristicProperties: { RaceTest: { minValue: 1 } },
                service: { getCharacteristic: vi.fn(() => characteristic) },
                supported: new Set<string>(),
                onCharacteristicGet: vi.fn(),
                onCharacteristicSet: vi.fn(),
                onCharacteristicChange: vi.fn(),
            }
            const { RED } = createRouteHarness({
                host: { childProcess: { refreshCharacteristics } },
                service,
            })
            let ready = initiallyReady
            RED.nodes.eachNode = (visit) => {
                if (!ready) throw new TypeError('activeFlowConfig is null')
                visit({ id: 'host', type: 'homekit-bridge' })
                visit({ id: 'service', type: 'homekit-service' })
            }

            APIFactory(RED as never).init()
            await vi.advanceTimersByTimeAsync(0)
            if (!initiallyReady) {
                expect(refreshCharacteristics).not.toHaveBeenCalled()
                expect(service.service.getCharacteristic).not.toHaveBeenCalled()
                ready = true
                await vi.advanceTimersByTimeAsync(1000)
            }

            expect(refreshCharacteristics).toHaveBeenCalledOnce()
            expect(service.service.getCharacteristic).toHaveBeenCalledOnce()
            expect(characteristic.setProps).toHaveBeenCalledWith({
                minValue: 1,
            })
            expect(characteristic.on).toHaveBeenCalledTimes(3)
            expect(service.supported.has('RaceTest')).toBe(true)
        }
    )

    it('contains corrupt stored custom characteristic definitions', async () => {
        vi.spyOn(
            buildStorage.Storage,
            'loadCustomCharacteristics'
        ).mockResolvedValue([null])
        const { RED, routes } = createRouteHarness()
        APIFactory(RED as never).init()
        await new Promise((resolve) => setImmediate(resolve))
        expect(routes.get.has('/nrchkb/config')).toBe(true)
    })

    it('sends only an error response when custom characteristic refresh fails', async () => {
        vi.spyOn(
            buildStorage.Storage,
            'saveCustomCharacteristics'
        ).mockResolvedValue(undefined)
        const { RED, routes } = createRouteHarness()
        APIFactory(RED as never).init()
        const response = createResponse()
        const send = vi.spyOn(response, 'sendStatus')
        await routes.post.get('/nrchkb/config')?.(
            { body: { customCharacteristics: [null] } },
            response
        )
        await new Promise((resolve) => setImmediate(resolve))
        expect(send.mock.calls).toEqual([[500]])
    })

    it('saves custom characteristics through the POST config route', async () => {
        const saveSpy = vi
            .spyOn(buildStorage.Storage, 'saveCustomCharacteristics')
            .mockResolvedValueOnce(undefined as never)

        const { RED, routes } = createRouteHarness()

        const api = APIFactory(RED as never)
        api.init()

        const response = createResponse()
        const postRoute = routes.post.get('/nrchkb/config')
        expect(postRoute).toBeDefined()
        await postRoute?.(
            {
                body: {
                    customCharacteristics: EveCharacteristics,
                },
            },
            response
        )

        await Promise.resolve()

        expect(saveSpy).toHaveBeenCalledWith(EveCharacteristics)
        expect(response.statusCode).toBe(200)
    })
})
