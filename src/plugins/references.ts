import type { NRCHKBPluginMetadata } from '../shared/PluginMetadata'

export function configFields(metadata?: NRCHKBPluginMetadata) {
    return (
        metadata?.editor?.sections
            .flatMap((section) => section.fields)
            .filter(
                (field) => field.type === 'config-node' && field.configNodeType
            ) ?? []
    )
}

// Node-RED remaps typed, top-level references when importing a flow.
export function instanceConfig(node: object, metadata?: NRCHKBPluginMetadata) {
    let result: Record<string, unknown> = {}
    try {
        const parsed = JSON.parse(Reflect.get(node, 'pluginConfig') || '{}')
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
            result = parsed
    } catch {
        /* Older flows may contain malformed JSON. */
    }
    for (const field of configFields(metadata)) {
        const key = 'ref_' + field.configNodeType + '_' + field.path
        if (Object.hasOwn(node, key))
            result[field.path] = Reflect.get(node, key)
    }
    return result
}
