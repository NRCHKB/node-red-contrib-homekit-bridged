import type {
    Accessory,
    CameraController,
    Characteristic,
    Service,
} from '@homebridge/hap-nodejs'

import type { NRCHKBPluginMetadata } from '../../shared/PluginMetadata'

export type * from '../../shared/PluginMetadata'
export type PluginHooks = {
    servicesChanged?: () => void
    unavailable?: (characteristic: Characteristic) => void
    input?: (command: unknown, signal: AbortSignal) => unknown
    admin?: (command: unknown) => unknown
    detach?: (removed: boolean) => void | Promise<void>
}
export type PluginRuntime = {
    readonly closing: boolean
    storagePath: () => string
    warn: (message: string) => void
    error: (message: string) => void
    register: (hooks: PluginHooks) => void
}

export type NRCHKBPluginAttachContext<TConfig = unknown> = {
    runtime?: PluginRuntime
    accessory: Accessory
    config: TConfig
    configureCameraController?: (controller: CameraController) => void
    node?: {
        on: (
            event: 'close',
            handler: (removed: boolean, done: () => void) => void
        ) => void
    }
    RED?: {
        nodes: {
            getNode: (id: string) => unknown
        }
    }
    serviceInformation: {
        name: string
        UUID: string
        serviceName: string
        config: Record<string, unknown>
    }
}

export type NRCHKBPluginFactory<TConfig = unknown> = {
    attach: (
        context: NRCHKBPluginAttachContext<TConfig>
    ) => Service | Promise<Service>
}

export type NRCHKBRegisteredPlugin<TConfig = unknown> = {
    metadata: NRCHKBPluginMetadata
    factory: NRCHKBPluginFactory<TConfig>
}

export type NRCHKBNodeRedPluginDefinition<TConfig = unknown> = {
    type: 'nrchkb-homekit-plugin'
    metadata: NRCHKBPluginMetadata
    factory?: NRCHKBPluginFactory<TConfig>
}

declare module '@node-red/registry' {
    interface PluginDefinition<TPluginDef> {
        metadata?: NRCHKBPluginMetadata
        factory?: NRCHKBPluginFactory
    }

    interface NodeAPIPlugins {
        getByType(
            type: 'nrchkb-homekit-plugin'
        ): NRCHKBNodeRedPluginDefinition[]
        registerPlugin<TConfig>(
            id: string,
            definition: NRCHKBNodeRedPluginDefinition<TConfig>
        ): void
    }
}
