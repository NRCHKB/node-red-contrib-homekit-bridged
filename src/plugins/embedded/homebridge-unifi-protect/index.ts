import {
    type CameraController,
    Service as HAPService,
} from '@homebridge/hap-nodejs'
import { logger } from '@nrchkb/logger'
import type UniFiControllerConfigType from '../../../lib/types/UniFiControllerConfigType'
import type { UniFiControllerCredentials } from '../../../lib/types/UniFiControllerConfigType'
import type {
    NRCHKBPluginAttachContext,
    NRCHKBPluginConfigEntry,
    NRCHKBPluginFactory,
    NRCHKBPluginMetadata,
} from '../../registry'
import { normalizePluginId, registerPlugin } from '../../registry'

export const HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_NAME = 'homebridge-unifi-protect'
export const HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_ID = normalizePluginId(
    'node-red-contrib-homekit-bridged',
    HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_NAME
)

type PackageJson = {
    version?: string
    license?: string
    author?: { name?: string } | string
    contributors?: Array<{ name?: string } | string>
}

export type HomebridgeUniFiProtectPluginConfig = {
    controller?: string
    camera?: string
    videoProcessor?: string
    verboseFfmpeg?: boolean
    audio?: boolean
    twoWayAudio?: boolean
    twoWayAudioDirect?: boolean
    hksv?: boolean
    hksvRecordingSwitch?: boolean
    motionSwitch?: boolean
    motionTrigger?: boolean
    occupancySensor?: boolean
    doorbellTrigger?: boolean
    featureOptions?: string
}

type HomebridgeApiShim = {
    hap: Omit<typeof import('@homebridge/hap-nodejs'), 'onCameraProblem'>
    platformAccessory: new (displayName: string, uuid: string) => unknown
    on: (event: string, handler: () => void) => void
    registerPlatformAccessories: (
        pluginName: string,
        platformName: string,
        accessories: unknown[]
    ) => void
    unregisterPlatformAccessories: (
        pluginName: string,
        platformName: string,
        accessories: unknown[]
    ) => void
    updatePlatformAccessories: (accessories: unknown[]) => void
    publishExternalAccessories: (
        pluginName: string,
        accessories: unknown[]
    ) => void
}

type HomebridgePlatformAccessoryShape = {
    _associatedHAPAccessory?: {
        bridged?: boolean
    }
}

type ProtectPlatformModule = {
    ProtectPlatform: new (
        log: unknown,
        config: Record<string, unknown>,
        api: HomebridgeApiShim
    ) => {
        accessories: unknown[]
        controllers: Array<{
            addHomeKitDevice: (device: ProtectDevice) => boolean
            shutdown: () => Promise<void>
        }>
        launchControllers: () => Promise<void>
    }
}

type ProtectDevice = {
    id?: string
    mac?: string
    name?: string
    marketName?: string
    modelKey?: string
}

type AccessoryWithContext = InstanceType<
    typeof import('@homebridge/hap-nodejs').Accessory
> & {
    context?: Record<string, unknown>
}

const requirePackageJson = (packageName: string): PackageJson => {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        return require(`${packageName}/package.json`) as PackageJson
    } catch (_) {
        return {}
    }
}

const upstreamPackage = requirePackageJson('homebridge-unifi-protect')

const toName = (value: { name?: string } | string | undefined): string =>
    typeof value === 'string' ? value : (value?.name ?? '')

const upstreamAuthor = toName(upstreamPackage.author)
const upstreamContributors =
    upstreamPackage.contributors?.map(toName).filter(Boolean) ?? []

const importEsm = (specifier: string): Promise<unknown> => {
    const importer = new Function('specifier', 'return import(specifier)')
    return importer(specifier) as Promise<unknown>
}

export const ensureHomebridgePlatformAccessoryShape = (
    accessory: unknown,
    bridged: boolean
): void => {
    const platformAccessory = accessory as HomebridgePlatformAccessoryShape

    platformAccessory._associatedHAPAccessory ??= {}
    platformAccessory._associatedHAPAccessory.bridged = bridged
}

const createHomebridgeLogger = () => {
    const log = logger('NRCHKB', 'HomebridgeUniFiProtect')

    const write =
        (level: 'debug' | 'info' | 'warn' | 'error') =>
        (message: string, ...parameters: unknown[]) => {
            const suffix = parameters.length ? ` ${parameters.join(' ')}` : ''
            const text = `${message}${suffix}`
            if (level === 'error') {
                log.error(text)
            } else {
                log.debug(text)
            }
        }

    return {
        debug: write('debug'),
        info: write('info'),
        warn: write('warn'),
        error: write('error'),
        success: write('info'),
        log: write('info'),
    }
}

const getControllerNode = (
    context: NRCHKBPluginAttachContext<HomebridgeUniFiProtectPluginConfig>
): UniFiControllerConfigType & { credentials?: UniFiControllerCredentials } => {
    const controllerId = context.config.controller
    if (!controllerId || !context.RED) {
        throw new Error('UniFi Protect controller is not configured.')
    }

    const controller = context.RED.nodes.getNode(controllerId) as
        | (UniFiControllerConfigType & {
              credentials?: UniFiControllerCredentials
          })
        | undefined

    if (!controller) {
        throw new Error(`UniFi controller "${controllerId}" was not found.`)
    }

    if ((controller.application ?? 'protect') !== 'protect') {
        throw new Error(
            'Selected UniFi controller is not a Protect controller.'
        )
    }

    if (
        !controller.address ||
        !controller.credentials?.username ||
        !controller.credentials.password
    ) {
        throw new Error(
            'UniFi Protect controller address, username, and password are required.'
        )
    }

    return controller
}

const getSelectedCamera = (
    context: NRCHKBPluginAttachContext<HomebridgeUniFiProtectPluginConfig>
): string => {
    const camera = context.config.camera?.trim()

    if (!camera) {
        throw new Error('Select a UniFi Protect camera before deploying.')
    }

    return camera
}

const splitFeatureOptions = (value?: string): string[] =>
    (value ?? '')
        .split(/\r?\n/)
        .map((entry) => entry.trim())
        .filter(Boolean)

const buildFeatureOptions = (
    config: HomebridgeUniFiProtectPluginConfig
): string[] => {
    const options = splitFeatureOptions(config.featureOptions)

    if (config.audio === false) {
        options.push('Disable.Audio')
    }
    if (config.twoWayAudio === false) {
        options.push('Disable.Audio.TwoWay')
    }
    if (config.twoWayAudioDirect === true) {
        options.push('Enable.Audio.TwoWay.Direct')
    }
    if (config.hksv === false) {
        options.push('Disable.Video.HKSV')
    }
    if (config.hksvRecordingSwitch === true) {
        options.push('Enable.Video.HKSV.Recording.Switch')
    }
    if (config.motionSwitch === true) {
        options.push('Enable.Motion.Switch')
    }
    if (config.motionTrigger === true) {
        options.push('Enable.Motion.Trigger')
    }
    if (config.occupancySensor === true) {
        options.push('Enable.Motion.OccupancySensor')
    }
    if (config.doorbellTrigger === true) {
        options.push('Enable.Doorbell.Trigger')
    }

    return options
}

const createHomebridgeApiShim = async (
    accessoryUuid: string
): Promise<{
    api: HomebridgeApiShim
    launch: () => void
    setCameraMac: (mac: string) => void
}> => {
    // Service 2 is bound to the legacy RTP controller's stream service.
    const { onCameraProblem: _onCameraProblem, ...hap } = await import(
        '@homebridge/hap-nodejs'
    )
    const launchHandlers: Array<() => void> = []
    let cameraMac: string | undefined
    const PlatformAccessoryShim = class extends hap.Accessory {
        context: Record<string, unknown> = {}

        constructor(displayName: string, uuid: string) {
            super(displayName, uuid)
            ensureHomebridgePlatformAccessoryShape(this, true)
        }
    }

    return {
        api: {
            hap: {
                ...hap,
                uuid: {
                    ...hap.uuid,
                    generate: (value) =>
                        value === cameraMac
                            ? accessoryUuid
                            : hap.uuid.generate(value),
                },
            },
            platformAccessory: PlatformAccessoryShim,
            on: (event, handler) => {
                if (event === 'didFinishLaunching') launchHandlers.push(handler)
                // NRCHKB awaits controller shutdown directly on close.
            },
            registerPlatformAccessories: (
                _pluginName,
                _platformName,
                accessories
            ) => {
                for (const accessory of accessories) {
                    ensureHomebridgePlatformAccessoryShape(accessory, true)
                }
            },
            unregisterPlatformAccessories: () => undefined,
            updatePlatformAccessories: () => undefined,
            publishExternalAccessories: (_pluginName, accessories) => {
                for (const accessory of accessories) {
                    ensureHomebridgePlatformAccessoryShape(accessory, false)
                }
            },
        },
        launch: () => {
            for (const handler of launchHandlers.splice(0)) handler()
        },
        setCameraMac: (mac) => {
            cameraMac = mac
        },
    }
}

const configureSelectedCameraOnly = (
    context: NRCHKBPluginAttachContext<HomebridgeUniFiProtectPluginConfig>,
    platform: InstanceType<ProtectPlatformModule['ProtectPlatform']>,
    selectedCamera: string,
    setCameraMac: (mac: string) => void,
    isClosing: () => boolean
): void => {
    const accessory = context.accessory as AccessoryWithContext
    accessory.context ??= {}
    ensureHomebridgePlatformAccessoryShape(accessory, true)

    // Forward controller setup to Service 2 while keeping HAP state on the
    // real accessory. Auxiliary accessories stay within the Protect platform.
    const configureController = (controller: CameraController) => {
        if (context.configureCameraController) {
            context.configureCameraController(controller)
        } else {
            accessory.configureController(controller)
        }
    }
    const protectAccessory = new Proxy(accessory, {
        get(target, property) {
            if (property === 'configureController') return configureController
            // Service 2 releases its own controller, or retains it on the
            // unpublished host so a restart can restore the camera state.
            if (
                property === 'removeController' &&
                isClosing() &&
                context.configureCameraController
            ) {
                return () => undefined
            }
            const value: unknown = Reflect.get(target, property, target)
            return typeof value === 'function' && property !== 'constructor'
                ? value.bind(target)
                : value
        },
    })
    platform.accessories = [protectAccessory]

    for (const controller of platform.controllers) {
        const addHomeKitDevice = controller.addHomeKitDevice.bind(controller)
        controller.addHomeKitDevice = (device: ProtectDevice): boolean => {
            if (
                device.modelKey !== 'camera' ||
                !device.mac ||
                (selectedCamera !== device.mac.toLowerCase() &&
                    selectedCamera !== device.id?.toLowerCase())
            ) {
                return false
            }

            setCameraMac(device.mac)
            if (!platform.accessories.includes(protectAccessory)) {
                platform.accessories.push(protectAccessory)
            }
            return addHomeKitDevice(device)
        }
    }
}

export const createHomebridgeUniFiProtectCleanup = (
    platform: Pick<
        InstanceType<ProtectPlatformModule['ProtectPlatform']>,
        'controllers'
    >,
    log: Pick<ReturnType<typeof createHomebridgeLogger>, 'error'>
): (() => Promise<void>) => {
    let pending: Promise<void> | undefined
    return () =>
        (pending ??= Promise.all(
            platform.controllers.map(async (controller) => {
                try {
                    await controller.shutdown()
                } catch (error) {
                    log.error(`Unable to shut down UniFi Protect: ${error}`)
                }
            })
        ).then(() => undefined))
}

export const homebridgeUniFiProtectPluginMetadata: NRCHKBPluginMetadata = {
    id: HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_ID,
    packageName: 'node-red-contrib-homekit-bridged',
    pluginName: HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_NAME,
    displayName: 'Homebridge UniFi Protect',
    author: 'NRCHKB',
    version: '1.0.0',
    description:
        'Adds a selected UniFi Protect camera using Homebridge UniFi Protect runtime behavior.',
    attachment: 'config-node',
    license: 'Apache-2.0',
    capabilities: {
        camera: true,
        snapshots: true,
        liveVideo: true,
        audio: true,
        twoWayAudio: true,
        secureVideo: true,
        experimental: ['twoWayAudio', 'secureVideo'],
    },
    prerequisites: {
        serviceNames: ['Camera'],
    },
    serviceNames: ['Camera'],
    multipleInstances: false,
    upstream: {
        packageName: 'homebridge-unifi-protect',
        packageVersion: upstreamPackage.version,
        projectName: 'Homebridge UniFi Protect',
        repoUrl: 'https://github.com/hjdhjd/homebridge-unifi-protect',
        license: upstreamPackage.license,
        authors: upstreamAuthor ? [upstreamAuthor] : [],
        contributors: upstreamContributors,
        disclaimer:
            'Original authors and contributors are credited for the upstream Homebridge plugin. NRCHKB owns and supports this embedded integration.',
    },
    editor: {
        defaultConfig: {
            controller: '',
            camera: '',
            videoProcessor: '',
            verboseFfmpeg: false,
            audio: true,
            twoWayAudio: true,
            twoWayAudioDirect: false,
            hksv: true,
            hksvRecordingSwitch: false,
            motionSwitch: false,
            motionTrigger: false,
            occupancySensor: false,
            doorbellTrigger: false,
            featureOptions: '',
        },
        sections: [
            {
                title: 'Controller',
                fields: [
                    {
                        path: 'controller',
                        label: 'UniFi Controller',
                        type: 'config-node',
                        icon: 'fa-server',
                        configNodeType: 'homekit-unifi-controller',
                    },
                ],
            },
            {
                title: 'Camera',
                fields: [
                    {
                        path: 'camera',
                        label: 'Camera',
                        type: 'dynamic-select',
                        icon: 'fa-video-camera',
                        optionsUrl:
                            'nrchkb/unifi/controllers/{controller}/protect/cameras',
                        optionsDependsOn: 'controller',
                    },
                ],
            },
            {
                title: 'Streaming & Audio',
                fields: [
                    {
                        path: 'videoProcessor',
                        label: 'FFmpeg Location',
                        type: 'text',
                        icon: 'fa-terminal',
                    },
                    {
                        path: 'verboseFfmpeg',
                        label: 'Verbose FFmpeg',
                        type: 'checkbox',
                        icon: 'fa-bug',
                        default: false,
                    },
                    {
                        path: 'audio',
                        label: 'Audio',
                        type: 'checkbox',
                        icon: 'fa-headphones',
                        default: true,
                    },
                    {
                        path: 'twoWayAudio',
                        label: 'Two-Way Audio',
                        type: 'checkbox',
                        icon: 'fa-microphone',
                        default: true,
                    },
                    {
                        path: 'twoWayAudioDirect',
                        label: 'Direct Two-Way Audio',
                        type: 'checkbox',
                        icon: 'fa-microphone',
                        default: false,
                    },
                ],
            },
            {
                title: 'Recording / HKSV',
                fields: [
                    {
                        path: 'hksv',
                        label: 'HomeKit Secure Video',
                        type: 'checkbox',
                        icon: 'fa-video-camera',
                        default: true,
                    },
                    {
                        path: 'hksvRecordingSwitch',
                        label: 'Recording Switch',
                        type: 'checkbox',
                        icon: 'fa-toggle-on',
                        default: false,
                    },
                ],
            },
            {
                title: 'Advanced',
                fields: [
                    {
                        path: 'motionSwitch',
                        label: 'Motion Switch',
                        type: 'checkbox',
                        icon: 'fa-toggle-on',
                        default: false,
                    },
                    {
                        path: 'motionTrigger',
                        label: 'Motion Trigger',
                        type: 'checkbox',
                        icon: 'fa-bell',
                        default: false,
                    },
                    {
                        path: 'occupancySensor',
                        label: 'Occupancy Sensor',
                        type: 'checkbox',
                        icon: 'fa-street-view',
                        default: false,
                    },
                    {
                        path: 'doorbellTrigger',
                        label: 'Doorbell Trigger',
                        type: 'checkbox',
                        icon: 'fa-bell-o',
                        default: false,
                    },
                    {
                        path: 'featureOptions',
                        label: 'Feature Options',
                        type: 'textarea',
                        icon: 'fa-list',
                        placeholder:
                            'HBUP 8 option per line (for example, Video.Timeshift.Livestream)',
                    },
                ],
            },
        ],
    },
}

export const attachHomebridgeUniFiProtectPlugin = async (
    context: NRCHKBPluginAttachContext<HomebridgeUniFiProtectPluginConfig>
) => {
    const selectedCamera = getSelectedCamera(context).toLowerCase()
    const controller = getControllerNode(context)
    const module = (await importEsm(
        'homebridge-unifi-protect/dist/platform.js'
    )) as ProtectPlatformModule
    const { api, launch, setCameraMac } = await createHomebridgeApiShim(
        context.accessory.UUID
    )

    const hbupConfig = {
        controllers: [
            {
                address: controller.address,
                username: controller.credentials?.username,
                password: controller.credentials?.password,
                name: controller.name,
                overrideAddress: controller.overrideAddress,
            },
        ],
        options: buildFeatureOptions(context.config),
        verboseFfmpeg: context.config.verboseFfmpeg === true,
        videoProcessor: context.config.videoProcessor || undefined,
    }

    const log = createHomebridgeLogger()
    const platform = new module.ProtectPlatform(log, hbupConfig, api)

    let closing = false
    configureSelectedCameraOnly(
        context,
        platform,
        selectedCamera,
        setCameraMac,
        () => closing
    )
    const cleanup = createHomebridgeUniFiProtectCleanup(platform, log)
    const launchControllers = platform.launchControllers.bind(platform)
    platform.launchControllers = async () => {
        try {
            await launchControllers()
        } catch (error) {
            log.error(`Unable to launch UniFi Protect: ${error}`)
        }
    }

    const service =
        context.accessory.getService(HAPService.CameraRTPStreamManagement) ??
        context.accessory.addService(
            HAPService.CameraRTPStreamManagement,
            context.serviceInformation.name
        )
    context.node?.on('close', (_removed, done) => {
        closing = true
        void cleanup().finally(done)
    })
    launch()
    return service
}

export const homebridgeUniFiProtectPluginFactory: NRCHKBPluginFactory<HomebridgeUniFiProtectPluginConfig> =
    {
        attach: attachHomebridgeUniFiProtectPlugin,
    }

export const registerHomebridgeUniFiProtectPlugin = () =>
    registerPlugin<HomebridgeUniFiProtectPluginConfig>(
        homebridgeUniFiProtectPluginMetadata,
        homebridgeUniFiProtectPluginFactory
    )

export const createHomebridgeUniFiProtectPluginEntry = (
    config: Partial<HomebridgeUniFiProtectPluginConfig>
): NRCHKBPluginConfigEntry<HomebridgeUniFiProtectPluginConfig> => ({
    id: HOMEBRIDGE_UNIFI_PROTECT_PLUGIN_ID,
    automatic: false,
    modified: true,
    config: {
        ...config,
    },
})
