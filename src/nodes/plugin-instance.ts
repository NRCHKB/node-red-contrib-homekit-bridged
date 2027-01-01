import type { Service } from '@homebridge/hap-nodejs'
import { logger } from '@nrchkb/logger'
import type { Node, NodeAPI, NodeConstructor, NodeDef } from 'node-red'
import type { NRCHKBLogLevel } from '../lib/utils/LogUtils'
import { scopedLogger } from '../lib/utils/LogUtils'
import { instanceConfig } from '../plugins/references'
import type { NRCHKBPluginAttachContext } from '../plugins/registry'
import { getPlugin } from '../plugins/registry'

const log = logger('NRCHKB', 'PluginInstance')

type PluginInstanceConfig = NodeDef & {
    pluginId?: string
    pluginConfig?: string
    logLevel?: NRCHKBLogLevel
    attachNRCHKBPlugin: (
        context: NRCHKBPluginAttachContext
    ) => Service | Promise<Service>
}

type PluginInstanceNode = Node & PluginInstanceConfig

module.exports = (RED: NodeAPI) => {
    const init: NodeConstructor<
        Node,
        PluginInstanceConfig,
        Record<never, never>
    > = function (config) {
        RED.nodes.createNode(this, config)
        const node = this as PluginInstanceNode
        Object.assign(node, config)
        const nodeLog = scopedLogger(
            'NRCHKB',
            'PluginInstance',
            node.name,
            node
        )

        node.attachNRCHKBPlugin = (context) => {
            const pluginId = node.pluginId

            if (!pluginId) {
                nodeLog.error('NRCHKB plugin instance has no plugin id.', false)
                throw new Error('NRCHKB plugin instance has no plugin id.')
            }

            const plugin = getPlugin(pluginId)

            if (!plugin) {
                nodeLog.error(
                    `NRCHKB plugin "${pluginId}" is not registered.`,
                    false
                )
                throw new Error(
                    `NRCHKB plugin "${pluginId}" is not registered.`
                )
            }

            return plugin.factory.attach({
                ...context,
                config: instanceConfig(node, plugin.metadata),
            })
        }
    }

    log.debug('Registering homekit-plugin-instance type')
    RED.nodes.registerType('homekit-plugin-instance', init)
}
