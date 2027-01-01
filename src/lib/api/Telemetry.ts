import * as os from 'node:os'
import * as path from 'node:path'
import type express from 'express'
import { initTelemetryService, normalizeScopes } from '../Telemetry'
import { type ApiContext } from './context'
export function registerTelemetry(ctx: ApiContext) {
    const { RED } = ctx
    ctx.log.debug('Initialize Telemetry API')

    const userDir =
        (RED.settings as { userDir?: string } | undefined)?.userDir ??
        path.join(os.homedir(), '.node-red')

    const telemetry = initTelemetryService({
        RED,
        userDir,
        nrchkbVersion: ctx.version,
    })
    telemetry.startScheduler()

    const checkWritePermission = (req: express.Request): boolean => {
        const auth = RED.auth as unknown as {
            hasPermission?: (
                userScope: string | string[],
                permission: string
            ) => boolean
        }
        const user = (
            req as unknown as { user?: { permissions?: string | string[] } }
        ).user
        if (typeof auth?.hasPermission === 'function' && user?.permissions) {
            return auth.hasPermission(user.permissions, 'nrchkb.write')
        }
        return true
    }

    RED.httpAdmin.post(
        '/nrchkb/telemetry/preview',
        RED.auth.needsPermission('nrchkb.read'),
        (req: express.Request, res: express.Response) => {
            res.json(telemetry.preview(normalizeScopes(req.body?.scopes)))
        }
    )
    RED.httpAdmin.get(
        '/nrchkb/telemetry/status',
        RED.auth.needsPermission('nrchkb.read'),
        (req: express.Request, res: express.Response) => {
            res.setHeader('Content-Type', 'application/json')
            res.json(telemetry.getStatus(checkWritePermission(req)))
        }
    )

    RED.httpAdmin.post(
        '/nrchkb/telemetry/consent',
        RED.auth.needsPermission('nrchkb.write'),
        (req: express.Request, res: express.Response) => {
            if (
                !req.body ||
                typeof req.body !== 'object' ||
                typeof req.body.scopes !== 'object' ||
                Array.isArray(req.body.scopes) ||
                req.body.scopes === null
            ) {
                res.status(400).json({
                    error: 'Request body must include a scopes object.',
                })
                return
            }

            if (
                !Number.isSafeInteger(req.body.expectedRevision) ||
                req.body.expectedRevision < 0
            ) {
                res.status(400).json({
                    error: 'A valid expectedRevision is required.',
                })
                return
            }
            if (req.body.expectedRevision !== telemetry.getState().revision) {
                res.status(409).json(telemetry.getStatus(true))
                return
            }
            try {
                telemetry.updateConsent(req.body.scopes)
            } catch {
                res.status(500).json({
                    error: 'Failed to save telemetry settings.',
                })
                return
            }
            const state = telemetry.getState()
            RED.comms.publish(
                'nrchkb/telemetry/updated',
                {
                    decisionMade: state.decisionMade,
                    revision: state.revision,
                    scopes: state.scopes,
                },
                false
            )
            res.setHeader('Content-Type', 'application/json')
            res.json(telemetry.getStatus(true))
        }
    )
    return telemetry
}
