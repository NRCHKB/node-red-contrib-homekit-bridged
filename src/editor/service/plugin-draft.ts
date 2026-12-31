import { normalizePlugins } from '../../shared/PluginEntries'
import type { Entry, ServiceNode } from './types'
export function pluginDraft(node: ServiceNode) {
    const initialPlugins = structuredClone(normalizePlugins(node.plugins))
    const initialServiceName = node.serviceName || ''
    let complete =
        node.pluginSetupComplete === true ||
        (!!initialServiceName && !initialPlugins.length)
    const getInitialPluginEntry = function (entry: Entry, index: number) {
        const indexedEntry = initialPlugins[index]

        if (indexedEntry && indexedEntry.id === entry.id) {
            return indexedEntry
        }

        return initialPlugins.find(function (initialEntry) {
            return initialEntry.id === entry.id
        })
    }

    return {
        getInitialPluginEntry,
        markConfigured() {
            complete = true
        },
        shouldSeedCamera(service: unknown, current: Entry | undefined) {
            return (
                !complete &&
                !initialServiceName &&
                service === 'Camera' &&
                !current
            )
        },
    }
}
