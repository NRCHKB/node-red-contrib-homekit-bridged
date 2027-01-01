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
    description?: string
    placeholder?: string
    default?: string | number | boolean
    options?: NRCHKBPluginEditorFieldOption[]
    configNodeType?: string
    configNodeModule?: string
    optionsUrl?: string
    optionsDependsOn?: string
    visibleWhen?: Record<string, string[]>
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
        description?: string
        buttons: {
            label: string
            action: string
            confirm?: string
            destructive?: boolean
            file?: 'upload' | 'download'
        }[]
    }
    defaultConfig?: Record<string, unknown>
    sections: NRCHKBPluginEditorSection[]
}

export type NRCHKBPluginMetadata = {
    apiVersion?: number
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
