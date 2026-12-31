import type express from 'express'
import {
    createPairingQRCodeDataURL,
    formatPinCodeForPairing,
} from '../PairingQRCode'
import type HAPHostNodeType from '../types/HAPHostNodeType'
import { type ApiContext, routeParameter } from './context'
export function registerPairing(ctx: ApiContext) {
    const { RED } = ctx
    const getHostPairedState = (hostNode: HAPHostNodeType) => {
        const accessoryInfo = (
            hostNode.host as unknown as {
                _accessoryInfo?: { paired: () => boolean }
            }
        )._accessoryInfo

        if (accessoryInfo) {
            hostNode.paired = accessoryInfo.paired()
        }

        return hostNode.paired
    }

    ctx.log.debug('Initialize Bridge Pairing API')

    RED.httpAdmin.get(
        '/nrchkb/bridge/:id/pairing',
        RED.auth.needsPermission('nrchkb.read'),
        async (req: express.Request, res: express.Response) => {
            const hostId = routeParameter(req.params.id)
            if (!hostId) {
                res.status(400).json({
                    error: 'Bridge id is required.',
                })
                return
            }
            const node = RED.nodes.getNode(hostId) as
                | HAPHostNodeType
                | undefined

            res.setHeader('Content-Type', 'application/json')

            if (
                !node ||
                (node.type !== 'homekit-bridge' &&
                    node.type !== 'homekit-standalone')
            ) {
                res.status(404).json({
                    error: 'Pairing host not found.',
                    paired: false,
                    published: false,
                })
                return
            }

            const bridgeName = node.config.bridgeName
            const pinCode = node.config.pinCode
            const paired = getHostPairedState(node)
            let formattedPinCode: ReturnType<typeof formatPinCodeForPairing>
            try {
                formattedPinCode = formatPinCodeForPairing(pinCode)
            } catch (_) {
                res.status(400).json({
                    bridgeName,
                    error: 'Invalid HomeKit PIN. Use 8 digits, XXXX-XXXX, or XXX-XX-XXX.',
                    paired,
                    published: node.published,
                    status: 'invalid-pin',
                })
                return
            }

            if (!node.published) {
                res.json({
                    bridgeName,
                    formattedPinCode,
                    paired,
                    pinCode,
                    published: false,
                    status: 'unpublished',
                })
                return
            }

            if (paired) {
                res.json({
                    bridgeName,
                    formattedPinCode,
                    paired: true,
                    pinCode,
                    published: true,
                    status: 'paired',
                })
                return
            }

            try {
                const setupUri = node.host.setupURI()
                const qrCodeDataUrl = await createPairingQRCodeDataURL(
                    setupUri,
                    pinCode
                )

                res.json({
                    bridgeName,
                    formattedPinCode,
                    paired: false,
                    pinCode,
                    published: true,
                    qrCodeDataUrl,
                    setupUri,
                    status: 'unpaired',
                })
            } catch (error) {
                ctx.log.error(
                    `Failed to generate pairing QR code for host ${hostId}: ${error}`
                )
                res.status(500).json({
                    bridgeName,
                    error: 'Failed to generate pairing QR code.',
                    formattedPinCode,
                    paired: false,
                    pinCode,
                    published: true,
                })
            }
        }
    )
}
