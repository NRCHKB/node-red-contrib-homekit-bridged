import { Accessory, Service, uuid } from '@homebridge/hap-nodejs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    createHomebridgeUniFiProtectCleanup,
    ensureHomebridgePlatformAccessoryShape,
    HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_ID,
    registerEmbeddedPlugins,
} from '../../plugins/embedded'
import { clearPluginsForTest, getPlugin } from '../../plugins/registry'

const { attachHomebridgeUniFiProtectPlugin } =
    require('../../../build/plugins/embedded/homebridge-unifi-protect') as typeof import('../../plugins/embedded/homebridge-unifi-protect')

type NvrFixture = {
    login: () => Promise<void>
    signal: AbortSignal
    shutdown: () => Promise<void>
    addHomeKitDevice: (device: Record<string, unknown>) => boolean
    deviceDescriptors: {
        camera: {
            projection: () => object
            construct: (accessory: Accessory) => {
                configure: () => void
                cleanup: () => void
            }
        }
    }
}

describe('Homebridge UniFi Protect embedded plugin', () => {
    afterEach(() => {
        clearPluginsForTest()
        vi.restoreAllMocks()
    })

    it('registers NRCHKB-owned metadata with upstream attribution', () => {
        registerEmbeddedPlugins()

        const plugin = getPlugin(HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_ID)

        expect(plugin?.metadata).toMatchObject({
            id: 'node-red-contrib-homekit-bridged:homebridge-unifi-protect',
            packageName: 'node-red-contrib-homekit-bridged',
            pluginName: 'homebridge-unifi-protect',
            displayName: 'Homebridge UniFi Protect',
            author: 'NRCHKB',
            prerequisites: {
                serviceNames: ['Camera'],
            },
            multipleInstances: false,
            upstream: expect.objectContaining({
                packageName: 'homebridge-unifi-protect',
                projectName: 'Homebridge UniFi Protect',
                license: 'ISC',
            }),
        })
    })

    it('exposes controller and discovered-camera editor fields', () => {
        registerEmbeddedPlugins()

        const plugin = getPlugin(HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_ID)
        const fields =
            plugin?.metadata.editor?.sections.flatMap(
                (section) => section.fields
            ) ?? []

        expect(fields).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: 'controller',
                    type: 'config-node',
                    configNodeType: 'homekit-unifi-controller',
                }),
                expect.objectContaining({
                    path: 'camera',
                    type: 'dynamic-select',
                    optionsDependsOn: 'controller',
                }),
                expect.objectContaining({
                    path: 'twoWayAudio',
                    type: 'checkbox',
                    default: true,
                }),
                expect.objectContaining({
                    path: 'featureOptions',
                    type: 'textarea',
                }),
            ])
        )
    })

    it('marks NRCHKB accessories with the Homebridge bridged shape expected by HBUP', () => {
        const accessory = {}

        ensureHomebridgePlatformAccessoryShape(accessory, true)

        expect(accessory).toMatchObject({
            _associatedHAPAccessory: {
                bridged: true,
            },
        })
    })

    it('awaits shutdown once and tolerates controller shutdown failures', async () => {
        const error = vi.fn()
        const failedShutdown = vi.fn().mockRejectedValue(new Error('failed'))
        const shutdown = vi.fn().mockResolvedValue(undefined)
        const cleanup = createHomebridgeUniFiProtectCleanup(
            {
                controllers: [
                    { addHomeKitDevice: vi.fn(), shutdown: failedShutdown },
                    { addHomeKitDevice: vi.fn(), shutdown },
                ],
            },
            { error }
        )

        const result = cleanup()
        expect(cleanup()).toBe(result)
        await result
        expect(failedShutdown).toHaveBeenCalledOnce()
        expect(shutdown).toHaveBeenCalledOnce()
        expect(error).toHaveBeenCalledOnce()
    })

    it.each(['camera-id', 'aabbccddeeff'])(
        'probes FFmpeg and adopts the camera selected by %s on the existing accessory',
        async (selection) => {
            const pluginUtils = 'homebridge-plugin-utils'
            const { FfmpegCodecs } = (await import(pluginUtils)) as {
                FfmpegCodecs: { probe: () => Promise<object> }
            }
            const { ProtectNvr } =
                require('homebridge-unifi-protect/dist/nvr/nvr.js') as {
                    ProtectNvr: { prototype: NvrFixture }
                }
            const probe = vi.spyOn(FfmpegCodecs, 'probe').mockResolvedValue({})
            let nvr: NvrFixture | undefined
            const login = vi
                .spyOn(ProtectNvr.prototype, 'login')
                .mockImplementation(async function (this: NvrFixture) {
                    nvr = this
                })
            const accessory = new Accessory('Camera', uuid.generate('existing'))
            let close:
                | ((removed: boolean, done: () => void) => void)
                | undefined
            const service = await attachHomebridgeUniFiProtectPlugin({
                accessory,
                config: { controller: 'controller', camera: selection },
                node: {
                    on: (_event, handler) => {
                        close = handler
                    },
                },
                RED: {
                    nodes: {
                        getNode: () => ({
                            name: 'Test controller',
                            address: '127.0.0.1',
                            credentials: { username: 'test', password: 'test' },
                        }),
                    },
                },
                serviceInformation: {
                    name: 'Camera',
                    UUID: 'camera-service',
                    serviceName: 'Camera',
                    config: {},
                },
            })

            try {
                expect(service.UUID).toBe(
                    Service.CameraRTPStreamManagement.UUID
                )
                expect(probe).toHaveBeenCalledOnce()
                expect(login).toHaveBeenCalledOnce()
                expect(nvr).toBeDefined()
                const controller = nvr!
                Object.defineProperty(controller, 'ufp', {
                    value: { mac: 'NVR' },
                })
                const construct = vi.fn((target: Accessory) => ({
                    configure: () =>
                        target.addService(
                            Service.MotionSensor,
                            'Protect motion'
                        ),
                    cleanup: () => undefined,
                }))
                controller.deviceDescriptors.camera = {
                    projection: () => ({}),
                    construct,
                }
                const selected = {
                    id: 'camera-id',
                    mac: 'AABBCCDDEEFF',
                    modelKey: 'camera',
                    isAdopted: true,
                }
                expect(
                    controller.addHomeKitDevice({
                        ...selected,
                        id: 'other',
                        mac: '001122334455',
                    })
                ).toBe(false)
                expect(controller.addHomeKitDevice(selected)).toBe(true)
                expect(construct).toHaveBeenCalledOnce()
                expect(construct.mock.calls[0]?.[0].UUID).toBe(accessory.UUID)
                expect(accessory.getService(Service.MotionSensor)).toBeDefined()
            } finally {
                const handler = close
                if (handler)
                    await new Promise<void>((done) => handler(false, done))
            }
            expect(nvr?.signal.aborted).toBe(true)
        }
    )
})
