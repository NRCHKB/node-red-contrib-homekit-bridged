import { Service } from '@homebridge/hap-nodejs'
import { logger } from '@nrchkb/logger'
import type { NodeAPI } from 'node-red'

import type HAPServiceNodeType from '../lib/types/HAPServiceNodeType'
import type HAPStatusConfigType from '../lib/types/HAPStatusConfigType'
import type HAPStatusNodeType from '../lib/types/HAPStatusNodeType'
import { scopedLogger } from '../lib/utils/LogUtils'
import { NodeStatusUtils } from '../lib/utils/NodeStatusUtils'

const log = logger('NRCHKB', 'HAPStatusNode')

module.exports = (RED: NodeAPI) => {
    log.debug('Registering homekit-status type')
    RED.nodes.registerType(
        'homekit-status',
        function (this: HAPStatusNodeType, config: HAPStatusConfigType) {
            this.config = config
            RED.nodes.createNode(this, config)
            const nodeLog = scopedLogger(
                'NRCHKB',
                'HAPStatusNode',
                this.name,
                this
            )

            this.nodeStatusUtils = new NodeStatusUtils(this)
            let closing = false

            try {
                this.serviceNode = RED.nodes.getNode(
                    this.config.serviceNodeId
                ) as HAPServiceNodeType
            } catch (error: any) {
                nodeLog.error(error)
            }

            this.on('input', async (_: Record<string, any>) => {
                if (this.serviceNode) {
                    try {
                        const child = this.serviceNode.hostNode?.childProcess
                        const serializedService = child
                            ? await child.rpc('status', {
                                  id: this.serviceNode.id,
                              })
                            : Service.serialize(this.serviceNode.service)
                        if (closing) return
                        this.nodeStatusUtils.setStatus(
                            {
                                fill: 'green',
                                shape: 'dot',
                                text: 'Done',
                            },
                            3000
                        )
                        this.send({
                            payload: serializedService,
                        })
                    } catch (error) {
                        if (closing) return
                        nodeLog.error(`Cannot read service status: ${error}`)
                        this.nodeStatusUtils.setStatus({
                            fill: 'red',
                            shape: 'ring',
                            text: 'Service unavailable',
                        })
                    }
                } else {
                    this.nodeStatusUtils.setStatus({
                        fill: 'red',
                        shape: 'dot',
                        text: 'Check your config',
                    })
                }
            })

            this.on('close', (_: boolean, done: () => void) => {
                closing = true
                this.nodeStatusUtils.cleanup()
                this.serviceNode = undefined
                done()
            })
        }
    )
}
