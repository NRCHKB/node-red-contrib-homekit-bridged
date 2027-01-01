import { type Accessory, Characteristic, Service } from '@homebridge/hap-nodejs'
import NRCHKBError from '../NRCHKBError'
import type HAPServiceConfigType from '../types/HAPServiceConfigType'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import type { scopedLogger } from '../utils/LogUtils'

export function serviceLifecycle(
    node: HAPServiceNodeType,
    log: ReturnType<typeof scopedLogger>,
    removeAdaptiveLightingController: () => void
) {
    function ensureService(
        accessory: Accessory,
        serviceInformation: { serviceName: string; UUID: string; name: string },
        parentService?: Service
    ) {
        const ServiceConstructor = (
            Service as unknown as Record<
                string,
                new (
                    name: string,
                    subtype: string
                ) => Service
            >
        )[serviceInformation.serviceName]

        if (typeof ServiceConstructor !== 'function') {
            throw new NRCHKBError(
                `Unknown HomeKit service "${serviceInformation.serviceName}".`
            )
        }

        const newService = new ServiceConstructor(
            serviceInformation.name,
            serviceInformation.UUID
        )
        log.debug(
            `Looking for service with UUID ${serviceInformation.UUID} ...`
        )

        // search for a service with the same subtype
        let service: Service | undefined = accessory.services.find(
            (service) => {
                return newService.subtype === service.subtype
            }
        )

        if (service && newService.UUID !== service.UUID) {
            // if the UUID and therefore the type changed, the whole service
            // will be replaced
            log.debug('... service type changed! Removing the old service.')
            removeAdaptiveLightingController()
            accessory.removeService(service)
            service = undefined
        }

        if (!service) {
            // if no matching service was found or the type changed, then a new
            // service will be added
            log.debug(
                `... didn't find it. Adding new ${serviceInformation.serviceName} service.`
            )

            service = accessory.addService(newService)
        } else {
            // if a service with the same UUID and subtype was found, it will
            // be updated and used
            log.debug('... found it! Updating it.')
            service
                .getCharacteristic(Characteristic.Name)
                .setValue(serviceInformation.name)
        }

        parentService?.addLinkedService(service)
        return service
    }
    const waitForParent = () => {
        log.debug('Waiting for Parent Service')

        return new Promise<HAPServiceNodeType>((resolve) => {
            node.nodeStatusUtils.setStatus({
                fill: 'blue',
                shape: 'dot',
                text: 'Waiting for Parent Service',
            })

            const checkAndWait = () => {
                const parentNode: HAPServiceNodeType = node.RED.nodes.getNode(
                    node.config.parentService
                ) as HAPServiceNodeType

                if (parentNode?.configured) {
                    node.waitForParentTimer = undefined
                    resolve(parentNode)
                } else {
                    node.waitForParentTimer = setTimeout(checkAndWait, 1000)
                }
            }
            checkAndWait()
        }).catch((error) => {
            log.error(`Waiting for Parent Service failed due to: ${error}`)
            throw new NRCHKBError(error)
        })
    }

    const handleWaitForSetup = <Config extends HAPServiceConfigType>(
        config: Config,
        msg: Record<string, unknown>,
        resolve: (newConfig: Config) => void
    ) => {
        if (node.setupDone) {
            return
        }

        const payload = msg?.payload
        const options =
            payload &&
            typeof payload === 'object' &&
            'nrchkb' in payload &&
            Object.hasOwn(payload, 'nrchkb')
                ? payload.nrchkb
                : undefined
        if (
            options &&
            typeof options === 'object' &&
            'setup' in options &&
            Object.hasOwn(options, 'setup') &&
            options.setup &&
            typeof options.setup === 'object' &&
            !Array.isArray(options.setup)
        ) {
            node.setupDone = true

            const newConfig = {
                ...config,
                ...options.setup,
            }

            node.removeListener('input', node.handleWaitForSetup)

            resolve(newConfig)
        } else {
            log.error(
                'Invalid message (required {"payload":{"nrchkb":{"setup":{}}}})'
            )
        }
    }

    return { ensureService, waitForParent, handleWaitForSetup }
}
export function updateServiceStatus(node: HAPServiceNodeType, text: string) {
    const reachable = node.reachable ?? node.parentNode?.reachable
    if (reachable === false) {
        for (const n of [node, ...(node.childNodes ?? [])])
            n.nodeStatusUtils.setStatus({
                fill: 'red',
                shape: 'ring',
                text: 'Not reachable',
                type: 'NO_RESPONSE',
            })
    } else {
        node.nodeStatusUtils.setStatus(
            { fill: 'yellow', shape: 'dot', text },
            3000
        )
        for (const n of node.childNodes ?? [])
            n.nodeStatusUtils.clearStatusByType('NO_RESPONSE')
        node.parentNode?.nodeStatusUtils.clearStatusByType('NO_RESPONSE')
    }
    return reachable
}
