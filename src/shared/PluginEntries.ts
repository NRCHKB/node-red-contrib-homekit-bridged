import type { NRCHKBPluginConfigEntry } from './PluginMetadata'
export function normalizePlugins(
    value: unknown,
    report?: (message: string) => void
): NRCHKBPluginConfigEntry[] {
    if (!value) return []
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value)
        } catch (error) {
            report?.(
                'Failed to parse plugin configuration due to ' + String(error)
            )
            return []
        }
    }
    if (!Array.isArray(value)) {
        report?.('Plugin configuration must be an array or JSON string.')
        return []
    }
    const entries = value.filter(
        (entry: unknown): entry is NRCHKBPluginConfigEntry =>
            !!entry &&
            typeof entry === 'object' &&
            'id' in entry &&
            typeof entry.id === 'string' &&
            entry.id.trim().length > 0
    )
    if (entries.length !== value.length)
        report?.('Skipping malformed plugin configuration entries.')
    return entries
}
