import type express from 'express'
import { registerEmbeddedPlugins } from '../../plugins/embedded'
import { listPlugins, registerNodeRedPlugins } from '../../plugins/registry'
import { pluginCommand } from '../../plugins/runtime'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import { type ApiContext } from './context'
export function registerPlugins(ctx: ApiContext) {
    const { RED } = ctx
    RED.httpAdmin.get(
        '/nrchkb/plugins',
        RED.auth.needsPermission('nrchkb.read'),
        (_req: express.Request, res: express.Response) => {
            registerNodeRedPlugins(RED)
            registerEmbeddedPlugins()
            res.setHeader('Content-Type', 'application/json')

            const available = listPlugins().map((plugin) => plugin.metadata)
            const unsupported = (
                RED.plugins?.getByType?.('nrchkb-homekit-plugin') ?? []
            )
                .map((definition) => definition.metadata)
                .filter(
                    (metadata) =>
                        metadata &&
                        metadata.apiVersion !== undefined &&
                        metadata.apiVersion !== 1 &&
                        !available.some((plugin) => plugin.id === metadata.id)
                )
                .map(
                    ({
                        id,
                        packageName,
                        displayName,
                        version,
                        apiVersion,
                    }) => ({
                        id,
                        packageName,
                        displayName,
                        version,
                        apiVersion,
                        capabilities: {},
                        description:
                            'Unsupported plugin API. Install a release compatible with API 1.',
                    })
                )
            res.json([...available, ...unsupported])
        }
    )

    RED.httpAdmin.post(
        '/nrchkb/plugins/:id/:pluginId/command',
        RED.auth.needsPermission('nrchkb.write'),
        async (req: express.Request, res: express.Response) => {
            try {
                const node = RED.nodes.getNode(String(req.params.id)) as
                    | HAPServiceNodeType
                    | undefined
                if (!node) throw Error('Deploy the service first')
                const pluginId = String(req.params.pluginId)
                const result = node.hostNode?.childProcess
                    ? await node.hostNode.childProcess.rpc('plugin-command', {
                          pluginId,
                          id: node.id,
                          command: req.body,
                      })
                    : await pluginCommand(node, pluginId, req.body)
                res.json(result)
            } catch (e) {
                res.status(400).json({ error: String(e) })
            }
        }
    )
}
