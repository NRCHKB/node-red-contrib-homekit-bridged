import {
    type Config,
    isConfig,
    slots as pluginSlotNames,
    type ServiceNode,
    type Slot,
} from './types'
export function pluginSlots(node: ServiceNode) {
    const isOccupiedPluginSlotValue = function (
        value: unknown
    ): value is string {
        return (
            typeof value === 'string' &&
            value.trim() !== '' &&
            value !== '_ADD_' &&
            value !== '_NONE_'
        )
    }

    const getPluginSlotValue = function (slot: Slot) {
        const inputValue = $('#node-input-' + slot).val()
        const savedValue = node[slot]

        if (isOccupiedPluginSlotValue(inputValue)) {
            return inputValue
        }

        if (isOccupiedPluginSlotValue(savedValue)) {
            return savedValue
        }

        return ''
    }

    const parsePluginInstanceConfig = function (value: unknown): Config {
        if (!value || typeof value !== 'string') {
            return {}
        }

        try {
            const parsed = JSON.parse(value)
            return isConfig(parsed) ? parsed : {}
        } catch (_) {
            return {}
        }
    }

    const readPluginSlotEntries = function () {
        return pluginSlotNames
            .map(function (slot) {
                const configNodeId = getPluginSlotValue(slot)
                const configNode = configNodeId
                    ? RED.nodes.node(configNodeId)
                    : undefined
                const pluginId = configNode && configNode.pluginId

                if (!configNodeId || !pluginId || !configNode) {
                    return undefined
                }

                return {
                    id: pluginId,
                    slot,
                    configNodeId,
                    config: parsePluginInstanceConfig(configNode.pluginConfig),
                }
            })
            .filter(function (entry) {
                return !!entry
            })
    }

    return { pluginSlotNames, getPluginSlotValue, readPluginSlotEntries }
}
