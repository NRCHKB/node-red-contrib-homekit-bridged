import type {
    NRCHKBPluginConfigEntry,
    NRCHKBPluginEditorField,
    NRCHKBPluginEditorMetadata,
    NRCHKBPluginMetadata,
} from '../../shared/PluginMetadata'
export type Plugin = NRCHKBPluginMetadata
export type Field = NRCHKBPluginEditorField
export type Actions = NonNullable<NRCHKBPluginEditorMetadata['actions']>
export type Config = Record<string, unknown>
export type Entry = NRCHKBPluginConfigEntry
export const slots = [
    'plugin1',
    'plugin2',
    'plugin3',
    'plugin4',
    'plugin5',
    'plugin6',
    'plugin7',
    'plugin8',
] as const
export type Slot = (typeof slots)[number]
export type SlotEntry = Entry & { slot: Slot; configNodeId: string }
export type ServiceNode = Partial<Record<Slot, string>> & {
    id: string
    z: string
    logLevel?: string
    hostType?: string | number
    parentService?: string
    isParent?: boolean
    bridge?: string
    accessoryId?: string
    serviceName?: string
    outputMode?: string
    outputs: number
    plugins?: string | Entry[]
    pluginSetupComplete?: boolean
    cameraConfigVideoProcessor?: string
    cameraConfigSource?: string
    cameraConfigStillImageSource?: string
    cameraConfigMaxStreams?: number
    cameraConfigMaxWidth?: number
    cameraConfigMaxHeight?: number
    cameraConfigMaxFPS?: number
    cameraConfigMaxBitrate?: number
    cameraConfigVideoCodec?: string
    cameraConfigAudio?: boolean
    cameraConfigPacketSize?: number
    cameraConfigMapVideo?: string
    cameraConfigMapAudio?: string
    cameraConfigVideoFilter?: string
    cameraConfigAdditionalCommandLine?: string
    cameraConfigDebug?: boolean
}
export function isConfig(value: unknown): value is Config {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function isSlot(value: unknown): value is Slot {
    return slots.some((slot) => slot === value)
}

interface PluginData {
    pluginEntry: Entry
    pluginInitialEntry: Entry
    pluginField: Field
    pluginDynamicValue: string
    hasCommands: (value: unknown, slots: string[]) => boolean
}

// jQuery stores a mix of metadata and callbacks under element-specific keys.
export function pluginData<K extends keyof PluginData>(
    element: JQuery,
    key: K
): PluginData[K] | undefined {
    return element.data(key)
}
