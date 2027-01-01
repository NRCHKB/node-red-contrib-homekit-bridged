import { type SerializedService, Service } from '@homebridge/hap-nodejs'
import type express from 'express'
import { catalogue } from '../CharacteristicCatalogue'
import { migrateFlow, migrateNode } from '../migration/NodeMigration'
import HapCategories from '../types/hap-nodejs/HapCategories'
import { type ApiContext } from './context'
export function registerServices(ctx: ApiContext) {
    const { RED } = ctx
    ctx.log.debug('Initialize Service API')

    type ServiceData = {
        [key: string]: Partial<SerializedService> & {
            nrchkbDisabledText?: string
            nrchkbHiddenInService2?: boolean
        }
    }

    // Service API response data
    const serviceData: ServiceData = {
        Camera: {
            displayName: 'Camera',
            constructorName: 'Camera',
        },
        BatteryService: {
            nrchkbDisabledText:
                'BatteryService (deprecated, replaced by Battery)',
        },
        BridgeConfiguration: {
            nrchkbDisabledText: 'BridgeConfiguration (deprecated, unused)',
        },
        BridgingState: {
            nrchkbDisabledText: 'BridgingState (deprecated, unused)',
        },
        CameraControl: {
            nrchkbDisabledText:
                'CameraControl (deprecated, replaced by Camera)',
            nrchkbHiddenInService2: true,
        },
        CameraEventRecordingManagement: {
            nrchkbDisabledText:
                'CameraEventRecordingManagement (deprecated, replaced by CameraRecordingManagement)',
        },
        Relay: {
            nrchkbDisabledText: 'Relay (deprecated, replaced by CloudRelay)',
        },
        Slat: {
            nrchkbDisabledText: 'Slat (deprecated, replaced by Slats)',
        },
        TimeInformation: {
            nrchkbDisabledText: 'TimeInformation (deprecated, unused)',
        },
        TunneledBTLEAccessoryService: {
            nrchkbDisabledText:
                'TunneledBTLEAccessoryService (deprecated, replaced by Tunnel)',
        },
    }

    Object.values(Service)
        .filter((service) => service.prototype instanceof Service)
        .map((service) => {
            const newService = Service.serialize(new service())
            newService.displayName = service.name
            return newService
        })
        .forEach((serialized) => {
            serviceData[serialized.displayName] = {
                ...serviceData?.[serialized.displayName],
                ...serialized,
            }
        })

    RED.httpAdmin.get(
        '/nrchkb/characteristics',
        RED.auth.needsPermission('nrchkb.read'),
        (req: express.Request, res: express.Response) => {
            res.json(catalogue(String(req.query.service ?? '')))
        }
    )
    // Retrieve Service Types
    RED.httpAdmin.get(
        '/nrchkb/service/types',
        RED.auth.needsPermission('nrchkb.read'),
        (_req: express.Request, res: express.Response) => {
            res.setHeader('Content-Type', 'application/json')
            res.json(serviceData)
        }
    )

    RED.httpAdmin.post(
        '/nrchkb/migration/node',
        RED.auth.needsPermission('nrchkb.write'),
        (req: express.Request, res: express.Response) => {
            if (!req.body || typeof req.body !== 'object') {
                res.status(400).json({
                    error: 'Request body must be a Node-RED node object.',
                })
                return
            }

            res.setHeader('Content-Type', 'application/json')
            res.json(migrateNode(req.body))
        }
    )

    RED.httpAdmin.post(
        '/nrchkb/migration/flow',
        RED.auth.needsPermission('nrchkb.write'),
        (req: express.Request, res: express.Response) => {
            if (!Array.isArray(req.body)) {
                res.status(400).json({
                    error: 'Request body must be an array of Node-RED nodes.',
                })
                return
            }

            res.setHeader('Content-Type', 'application/json')
            res.json(migrateFlow(req.body))
        }
    )
    ctx.log.debug('Initialize Accessory API')

    // Accessory Categories API response data
    const accessoryCategoriesData: {
        [key: number]: string
    } = {}

    // Prepare Accessory data once
    Object.keys(HapCategories)
        .sort()
        .filter((x) => parseInt(x, 10) >= 0)
        .forEach((key) => {
            const keyNumber = key as unknown as number
            accessoryCategoriesData[keyNumber] = HapCategories[keyNumber]
        })

    // Retrieve Accessory Types
    RED.httpAdmin.get(
        '/nrchkb/accessory/categories',
        RED.auth.needsPermission('nrchkb.read'),
        (_req: express.Request, res: express.Response) => {
            res.setHeader('Content-Type', 'application/json')
            res.json(accessoryCategoriesData)
        }
    )
}
