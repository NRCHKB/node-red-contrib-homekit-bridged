import { type Accessory, Service } from '@homebridge/hap-nodejs'
import type { logger } from '@nrchkb/logger'
import {
    getPlugin,
    type NRCHKBPluginAttachContext,
    validatePluginAttachments,
} from '../../plugins/registry'
import { pluginRuntime } from '../../plugins/runtime'
import { normalizePlugins } from '../../shared/PluginEntries'
import { registerCameraController } from '../camera/CameraControl'
import NRCHKBError from '../NRCHKBError'
import { removeCharacteristicListeners } from '../runtime/ServiceSubscriptions'
import type HAPService2ConfigType from '../types/HAPService2ConfigType'
import type HAPService2NodeType from '../types/HAPService2NodeType'
export async function attachPlugins(
    node: HAPService2NodeType,
    log: ReturnType<typeof logger>,
    accessory: Accessory,
    serviceInformation: {
        name: string
        UUID: string
        serviceName: string
        config: HAPService2ConfigType
    }
): Promise<Service | undefined> {
    type NRCHKBPluginInstanceNode = {
        id?: string
        type?: string
        pluginId?: string
        attachNRCHKBPlugin?: (
            context: NRCHKBPluginAttachContext
        ) => Service | Promise<Service>
    }

    const createAttachContext = (
        id: string,
        config: unknown
    ): NRCHKBPluginAttachContext => ({
        accessory,
        runtime: pluginRuntime(node, accessory, id),
        config,
        node,
        RED: node.RED,
        configureCameraController: (controller) => {
            if (node.nrchkbClosing) {
                throw new NRCHKBError(
                    'Camera service closed during plugin setup.'
                )
            }
            registerCameraController(node, accessory, controller)

            // A network camera can finish controller setup after its flow
            // has started with a placeholder RTP service.
            const previous = node.service
            const stream = controller.streamManagements[0]?.getService()
            if (
                !stream ||
                !previous ||
                previous === stream ||
                previous.UUID !== Service.CameraRTPStreamManagement.UUID
            )
                return

            for (const service of accessory.services) {
                if (service.linkedServices.includes(previous)) {
                    service.removeLinkedService(previous)
                    service.addLinkedService(stream)
                }
            }
            for (const service of previous.linkedServices) {
                stream.addLinkedService(service)
            }
            for (const child of node.childNodes ?? []) {
                if (child.parentService === previous)
                    child.parentService = stream
            }
            removeCharacteristicListeners(node, previous)
            if (
                !controller.streamManagements.some(
                    (management) => management.getService() === previous
                )
            )
                accessory.removeService(previous)

            const buildCharacteristicUtils: typeof import('./CharacteristicUtils2') =
                require('./CharacteristicUtils2')
            const characteristics = buildCharacteristicUtils(node)
            node.service = stream
            node.characteristicProperties = characteristics.load(
                stream,
                node.config
            )
            node.supported = characteristics.subscribeAndGetSupported(stream)
        },
        serviceInformation: {
            name: serviceInformation.name,
            UUID: serviceInformation.UUID,
            serviceName: serviceInformation.serviceName,
            config: serviceInformation.config as unknown as Record<
                string,
                unknown
            >,
        },
    })

    const pluginSlots = [
        serviceInformation.config.plugin1,
        serviceInformation.config.plugin2,
        serviceInformation.config.plugin3,
        serviceInformation.config.plugin4,
        serviceInformation.config.plugin5,
        serviceInformation.config.plugin6,
        serviceInformation.config.plugin7,
        serviceInformation.config.plugin8,
    ].filter(
        (pluginNodeId): pluginNodeId is string =>
            typeof pluginNodeId === 'string' && pluginNodeId.trim() !== ''
    )

    const pluginNodes = pluginSlots.map((pluginNodeId) => {
        const pluginNode = node.RED.nodes.getNode(pluginNodeId) as
            | NRCHKBPluginInstanceNode
            | undefined

        if (!pluginNode) {
            throw new NRCHKBError(
                `Plugin config node "${pluginNodeId}" was not found.`
            )
        }

        if (typeof pluginNode.attachNRCHKBPlugin !== 'function') {
            throw new NRCHKBError(
                `Config node "${pluginNodeId}" is not an NRCHKB plugin instance.`
            )
        }

        return {
            pluginId: pluginNode.pluginId,
            attach: pluginNode.attachNRCHKBPlugin,
        }
    })

    const pluginEntries = normalizePlugins(
        serviceInformation.config.plugins,
        (message) => log.error(message)
    )

    validatePluginAttachments(serviceInformation.serviceName, [
        ...pluginNodes.flatMap((pluginNode) =>
            pluginNode.pluginId ? [pluginNode.pluginId] : []
        ),
        ...pluginEntries.map((pluginEntry) => pluginEntry.id),
    ])

    let cameraService: Service | undefined
    const useCameraService = (service: Service) => {
        if (
            serviceInformation.serviceName === 'Camera' &&
            service?.UUID === Service.CameraRTPStreamManagement.UUID
        ) {
            cameraService = service
        }
    }

    for (const pluginNode of pluginNodes) {
        useCameraService(
            await pluginNode.attach(
                createAttachContext(pluginNode.pluginId ?? '', {})
            )
        )
    }

    for (const pluginConfig of pluginEntries) {
        const pluginDefinition = getPlugin(pluginConfig.id)
        if (!pluginDefinition) {
            throw new NRCHKBError(
                `Plugin "${pluginConfig.id}" is not registered.`
            )
        }

        useCameraService(
            await pluginDefinition.factory.attach(
                createAttachContext(pluginConfig.id, pluginConfig.config)
            )
        )
    }
    return cameraService
}
