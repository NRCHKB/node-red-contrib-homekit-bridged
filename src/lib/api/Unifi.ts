import type express from 'express'
import type UniFiControllerConfigType from '../types/UniFiControllerConfigType'
import type { UniFiControllerCredentials } from '../types/UniFiControllerConfigType'
import {
    assertProtectControllerConfig,
    discoverProtectCameras,
} from '../unifi/ProtectDiscovery'
import { type ApiContext, routeParameter } from './context'
export function registerUnifi(ctx: ApiContext) {
    const { RED } = ctx
    RED.httpAdmin.get(
        '/nrchkb/unifi/controllers/:id/test',
        RED.auth.needsPermission('nrchkb.read'),
        async (req: express.Request, res: express.Response) => {
            const controllerId = routeParameter(req.params.id)
            if (!controllerId) {
                res.status(400).json({
                    error: 'UniFi controller id is required.',
                })
                return
            }

            const controller = RED.nodes.getNode(
                controllerId
            ) as UniFiControllerConfigType & {
                credentials?: UniFiControllerCredentials
            }

            if (!controller) {
                res.status(404).json({
                    error: 'UniFi controller config node was not found.',
                })
                return
            }

            try {
                assertProtectControllerConfig(
                    controller,
                    controller.credentials ?? {}
                )
                await discoverProtectCameras(
                    controller,
                    controller.credentials ?? {}
                )
                res.json({ ok: true })
            } catch (error) {
                res.status(400).json({
                    error:
                        error instanceof Error
                            ? error.message
                            : 'Unable to connect to UniFi Protect.',
                })
            }
        }
    )

    RED.httpAdmin.get(
        '/nrchkb/unifi/controllers/:id/protect/cameras',
        RED.auth.needsPermission('nrchkb.read'),
        async (req: express.Request, res: express.Response) => {
            const controllerId = routeParameter(req.params.id)
            if (!controllerId) {
                res.status(400).json({
                    error: 'UniFi controller id is required.',
                })
                return
            }

            const controller = RED.nodes.getNode(
                controllerId
            ) as UniFiControllerConfigType & {
                credentials?: UniFiControllerCredentials
            }

            if (!controller) {
                res.status(404).json({
                    error: 'UniFi controller config node was not found.',
                })
                return
            }

            try {
                const cameras = await discoverProtectCameras(
                    controller,
                    controller.credentials ?? {}
                )

                res.json(
                    cameras.map((camera) => ({
                        value: camera.mac,
                        label: `${camera.name ?? camera.marketName ?? camera.mac} (${camera.mac})`,
                        id: camera.id,
                        mac: camera.mac,
                        state: camera.state,
                    }))
                )
            } catch (error) {
                res.status(400).json({
                    error:
                        error instanceof Error
                            ? error.message
                            : 'Unable to discover UniFi Protect cameras.',
                })
            }
        }
    )
}
