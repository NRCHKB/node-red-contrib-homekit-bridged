import type {
    Accessory,
    CameraController,
    Characteristic,
    Service,
} from '@homebridge/hap-nodejs'

export type NRCHKBPluginCapabilities = {
    commands?: boolean
    camera?: boolean
    snapshots?: boolean
    liveVideo?: boolean
    audio?: boolean
    twoWayAudio?: boolean
    secureVideo?: boolean
    experimental?: string[]
}

export type NRCHKBPluginPrerequisites = {
    serviceNames?: string[]
}

export type NRCHKBPluginUpstreamMetadata = {
    packageName: string
    packageVersion?: string
    projectName?: string
    repoUrl?: string
    license?: string
    authors?: string[]
    contributors?: string[]
    disclaimer?: string
}

export type NRCHKBPluginEditorFieldOption = {
    value: string
    label: string
}

export type NRCHKBPluginEditorField = {
    path: string
    label: string
    type:
        | 'text'
        | 'number'
        | 'checkbox'
        | 'select'
        | 'password'
        | 'textarea'
        | 'config-node'
        | 'dynamic-select'
    icon?: string
    placeholder?: string
    default?: string | number | boolean
    options?: NRCHKBPluginEditorFieldOption[]
    configNodeType?: string
    optionsUrl?: string
    optionsDependsOn?: string
}

export type NRCHKBPluginEditorSection = {
    title?: string
    description?: string
    icon?: string
    collapsed?: boolean
    fields: NRCHKBPluginEditorField[]
}

export type NRCHKBPluginEditorMetadata = {
    actions?: {
        itemsKey?: string
        title: string
        buttons: {
            label: string
            action: string
            confirm?: string
            file?: 'upload' | 'download'
        }[]
    }
    defaultConfig?: Record<string, unknown>
    sections: NRCHKBPluginEditorSection[]
}

export type NRCHKBPluginMetadata = {
    id: string
    packageName: string
    pluginName: string
    displayName: string
    author: string
    version: string
    description: string
    attachment?: 'inline' | 'config-node'
    capabilities: NRCHKBPluginCapabilities
    prerequisites?: NRCHKBPluginPrerequisites
    serviceNames?: string[]
    multipleInstances?: boolean
    license?: string
    upstream?: NRCHKBPluginUpstreamMetadata
    editor?: NRCHKBPluginEditorMetadata
}

export type NRCHKBPluginConfigEntry<TConfig = unknown> = {
    id: string
    config?: TConfig
    automatic?: boolean
    modified?: boolean
}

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
