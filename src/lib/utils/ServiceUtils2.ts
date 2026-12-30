import {
    type Accessory,
    type Characteristic,
    type CharacteristicChange,
    CharacteristicEventTypes,
    type CharacteristicGetCallback,
    type CharacteristicSetCallback,
    type CharacteristicValue,
    HAPStatus,
    HapStatusError,
    type Service,
} from '@homebridge/hap-nodejs'
import { logger } from '@nrchkb/logger'
import { registerEmbeddedPlugins } from '../../plugins/embedded'
import {
    getPlugin,
    type NRCHKBPluginAttachContext,
    NRCHKBPluginConfigEntry,
    registerNodeRedPlugins,
    validatePluginAttachments,
} from '../../plugins/registry'
import {
    detachPlugins,
    notifyPlugins,
    pluginInput,
    pluginRuntime,
} from '../../plugins/runtime'
import {
    registerCameraController,
    releaseCameraController,
} from '../camera/CameraControl'
import type {
    HAPConnection,
    HAPUsername,
    SessionIdentifier,
} from '../hap/hap-nodejs'
import NRCHKBError from '../NRCHKBError'
import { acceptInput, writeInput } from '../runtime/CharacteristicState'
import { valueStore } from '../runtime/ValueStore'
import { Storage } from '../Storage'
import type HAPService2ConfigType from '../types/HAPService2ConfigType'
import type HAPService2NodeType from '../types/HAPService2NodeType'
import { scopedLogger } from './LogUtils'

import buildServiceUtils = require('./ServiceUtils')

// register once in the application

registerEmbeddedPlugins()

const describeContext = (context: unknown): string => {
    if (context === null) {
        return 'null'
    }

    if (context === undefined) {
        return 'undefined'
    }

    const type = typeof context
    if (type !== 'object') {
        return String(context)
    }

    if (Array.isArray(context)) {
        return `Array(${context.length})`
    }

    const keys = Object.keys(context as Record<string, unknown>)
    return keys.length > 0
        ? `Object(${keys.slice(0, 5).join(',')}${keys.length > 5 ? ',...' : ''})`
        : 'Object'
}

const describeSupported = (supported: Set<string>): string =>
    Array.from(supported).join("', '")

const isPluginEntry = (value: unknown): value is NRCHKBPluginConfigEntry => {
    if (typeof value !== 'object' || value === null) {
        return false
    }

    const id = (value as Record<string, unknown>).id
    return typeof id === 'string' && id.trim().length > 0
}

const parsePluginEntries = (
    value: unknown,
    log: ReturnType<typeof logger>
): NRCHKBPluginConfigEntry[] => {
    if (!value) {
        return []
    }

    const normalize = (entries: unknown[]): NRCHKBPluginConfigEntry[] => {
        const validEntries = entries.filter(isPluginEntry)
        if (validEntries.length !== entries.length) {
            log.error('Skipping malformed plugin configuration entries.')
        }
        return validEntries
    }

    if (Array.isArray(value)) {
        return normalize(value)
    }

    if (typeof value !== 'string') {
        log.error('Plugin configuration must be an array or JSON string.')
        return []
    }

    try {
        const parsed = JSON.parse(value) as unknown
        return Array.isArray(parsed) ? normalize(parsed) : []
    } catch (error) {
        log.error(`Failed to parse plugin configuration due to ${error}`)
        return []
    }
}

const buildServiceUtils2 = (node: HAPService2NodeType) => {
    const log = scopedLogger('NRCHKB', 'ServiceUtils2', node.config.name, node)

    registerNodeRedPlugins(node.RED)

    const ServiceUtilsLegacy = buildServiceUtils(node)

    const { Service, Characteristic } = require('@homebridge/hap-nodejs')

    const NO_RESPONSE_MSG = 'NO_RESPONSE'
    const isLegacyOutputMode = () => node.config.outputMode === 'legacy'

    type HAPServiceNodeEvent = {
        name: CharacteristicEventTypes // Event type
        context?: {
            callbackID?: string // ID used to update Characteristic value with get event
            key?: string // Characteristic key
            reason?: string
        } & Record<string, unknown> // Additional event data provided by event caller
    }

    type HAPServiceMessage = {
        nrchkb?: Record<string, unknown>
        payload?: { [key: string]: any }
        hap?: {
            context?: Record<string, unknown>
            oldValue?: any
            newValue?: any
            reachable?: boolean
            event?: HAPServiceNodeEvent
            session?: {
                sessionID?: SessionIdentifier
                username?: HAPUsername
                remoteAddress?: string
                localAddress?: string
                httpPort?: number
            }
            allChars: { [key: string]: any }
        }
        name?: string
        topic?: string
    }

    const output = function (
        this: Characteristic,
        allCharacteristics: Characteristic[],
        event: CharacteristicEventTypes | HAPServiceNodeEvent,
        { context, oldValue, newValue }: any,
        connection?: HAPConnection
    ) {
        const eventObject = typeof event === 'object' ? event : { name: event }

        log.debug(
            `${eventObject.name} event, oldValue: ${oldValue}, newValue: ${newValue}, connection ${connection?.sessionID}`
        )

        const msg: HAPServiceMessage = {
            name: node.name,
            topic: node.config.topic ? node.config.topic : node.topic_in,
        }
        msg.payload = {}
        const allChars: { [key: string]: any } = {}
        for (const singleChar of allCharacteristics) {
            const cKey = singleChar.constructor.name
            allChars[cKey] = singleChar.value
        }
        msg.hap = {
            event: eventObject,
            allChars,
            oldValue,
        }

        if (context) {
            msg.hap.context = context
        }

        const key = this.constructor.name

        msg.hap.reachable = node.reachable ?? node.parentNode?.reachable

        if (msg.hap.reachable === false) {
            ;[node, ...(node.childNodes ?? [])].forEach((n) => {
                n.nodeStatusUtils.setStatus({
                    fill: 'red',
                    shape: 'ring',
                    text: 'Not reachable',
                    type: 'NO_RESPONSE',
                })
            })
        } else {
            msg.hap.newValue = newValue

            node.nodeStatusUtils.setStatus(
                {
                    fill: 'yellow',
                    shape: 'dot',
                    text: `[${eventObject.name}] ${key}${
                        newValue !== undefined ? `: ${newValue}` : ''
                    }`,
                },
                3000
            )

            node.childNodes?.forEach((n) => {
                n.nodeStatusUtils.clearStatusByType('NO_RESPONSE')
            })
            node.parentNode?.nodeStatusUtils.clearStatusByType('NO_RESPONSE')
        }

        msg.payload[key] = newValue

        if (connection) {
            msg.hap.session = {
                sessionID: connection.sessionID,
                username: connection.username,
                remoteAddress: connection.remoteAddress,
                localAddress: connection.localAddress,
                httpPort: connection.remotePort,
            }
        }

        log.debug(
            `${node.name} received ${eventObject.name} ${key}: ${newValue}`
        )

        if (
            connection ||
            context ||
            node.hostNode.config.allowMessagePassthrough
        ) {
            node.send(msg)
        }
    }

    const onCharacteristicGet = (allCharacteristics: Characteristic[]) =>
        function (
            this: Characteristic,
            callback: CharacteristicGetCallback | undefined,
            _context: any,
            connection?: HAPConnection
        ) {
            if (isLegacyOutputMode()) {
                ServiceUtilsLegacy.onCharacteristicGet.call(
                    this,
                    callback,
                    _context,
                    connection
                )
                return
            }

            const oldValue = this.value

            const delayedCallback = (value?: any) => {
                const newValue = value ?? this.value
                if (callback) {
                    try {
                        callback(
                            (node.parentNode ?? node).reachable
                                ? null
                                : new HapStatusError(
                                      HAPStatus.SERVICE_COMMUNICATION_FAILURE
                                  ),
                            newValue
                        )
                    } catch (_) {}
                }

                output.call(
                    this,
                    allCharacteristics,
                    {
                        name: CharacteristicEventTypes.GET,
                        context: { key: this.displayName },
                    },
                    { oldValue, newValue },
                    connection
                )
            }

            if (callback && node.config.useEventCallback) {
                const callbackID = Storage.saveCallback({
                    event: CharacteristicEventTypes.GET,
                    callback: delayedCallback,
                })

                log.debug(
                    `Registered callback ${callbackID} for Characteristic ${this.displayName}`
                )

                output.call(
                    this,
                    allCharacteristics,
                    {
                        name: CharacteristicEventTypes.GET,
                        context: { callbackID, key: this.displayName },
                    },
                    { oldValue },
                    connection
                )
            } else {
                delayedCallback()
            }
        }

    const onCharacteristicSet = (allCharacteristics: Characteristic[]) =>
        function (
            this: Characteristic,
            newValue: CharacteristicValue,
            callback: CharacteristicSetCallback | undefined,
            _context: any,
            connection?: HAPConnection
        ) {
            if (isLegacyOutputMode()) {
                ServiceUtilsLegacy.onCharacteristicSet(allCharacteristics).call(
                    this,
                    newValue,
                    callback,
                    _context,
                    connection
                )
                return
            }

            try {
                if (callback) {
                    callback(
                        (node.parentNode ?? node).reachable
                            ? null
                            : new HapStatusError(
                                  HAPStatus.SERVICE_COMMUNICATION_FAILURE
                              )
                    )
                }
            } catch (_) {}

            output.call(
                this,
                allCharacteristics,
                {
                    name: CharacteristicEventTypes.SET,
                    context: { key: this.displayName },
                },
                { newValue },
                connection
            )
        }

    const onCharacteristicChange = (allCharacteristics: Characteristic[]) =>
        function (this: Characteristic, change: CharacteristicChange) {
            if (isLegacyOutputMode()) {
                ServiceUtilsLegacy.onCharacteristicChange(
                    allCharacteristics
                ).call(this, change)
                return
            }

            const { oldValue, newValue, context, originator, reason } = change

            log.debug(
                `onCharacteristicChange with reason: ${reason}, oldValue: ${oldValue}, newValue: ${newValue}, context ${describeContext(context)} on connection ${originator?.sessionID}`
            )

            if (oldValue !== newValue) {
                output.call(
                    this,
                    allCharacteristics,
                    {
                        name: CharacteristicEventTypes.CHANGE,
                        context: { reason, key: this.displayName },
                    },
                    { oldValue, newValue, context },
                    originator
                )
            }
        }

    const applyPayload = (
        msg: HAPServiceMessage,
        pending?: Promise<void>[]
    ) => {
        if (msg.payload) {
            // payload must be an object
            const type = typeof msg.payload

            if (type !== 'object') {
                log.error(`Invalid payload type: ${type}`)
                return
            }
        } else {
            log.error('Invalid message (payload missing)')
            return
        }

        let context: any = null
        if (msg.payload.Context) {
            context = msg.payload.Context
            delete msg.payload.Context
        }

        node.topic_in = msg.topic ?? ''

        for (const key in msg.payload) {
            if (!Object.hasOwn(msg.payload, key)) {
                continue
            }

            if (!node.supported.has(key)) {
                if (
                    !isLegacyOutputMode() &&
                    node.config.useEventCallback &&
                    Storage.uuid4Validate(key)
                ) {
                    const callbackID = key
                    const callbackValue = msg.payload?.[key]
                    const eventCallback = Storage.loadCallback(callbackID)

                    if (eventCallback) {
                        log.debug(
                            `Calling ${eventCallback.event} callback ${callbackID}`
                        )
                        eventCallback.callback(callbackValue)
                    } else {
                        log.error(`Callback ${callbackID} timeout`)
                    }
                } else if (
                    key === 'AdaptiveLightingController' &&
                    node.adaptiveLightingController
                ) {
                    const value = msg.payload?.[key]
                    const event = value?.event

                    if (event === 'disable') {
                        node.adaptiveLightingController?.disableAdaptiveLighting()
                    }
                } else {
                    log.error(
                        `Instead of '${key}' try one of these characteristics: '${describeSupported(node.supported)}'`
                    )
                }
            } else {
                const value = msg.payload?.[key]
                const normalizedValue =
                    value === NO_RESPONSE_MSG ? false : value

                const parentNode = node.parentNode ?? node
                parentNode.reachable = value !== NO_RESPONSE_MSG

                const characteristic = node.service.getCharacteristic(
                    Characteristic[key]
                )

                if (value === NO_RESPONSE_MSG)
                    notifyPlugins(node.accessory, characteristic)
                let done: ((error: unknown) => void) | undefined
                if (pending)
                    pending.push(
                        new Promise<void>((resolve, reject) => {
                            done = (error) =>
                                error == null ? resolve() : reject(error)
                        })
                    )
                if (
                    value !== NO_RESPONSE_MSG &&
                    acceptInput(characteristic, normalizedValue, context, done)
                )
                    continue
                if (done) {
                    writeInput(characteristic, normalizedValue, context, done)
                } else if (context !== null) {
                    characteristic.setValue(normalizedValue, context)
                } else {
                    characteristic.setValue(normalizedValue)
                }
            }
        }
    }

    const onInput = (msg: HAPServiceMessage) => {
        if (
            node.config.filter &&
            msg.topic !== (node.config.topic ?? node.name)
        ) {
            log.debug(
                "msg.topic doesn't match configured value and filter is enabled. Dropping message."
            )
            return
        }
        if (!msg.nrchkb || !Object.hasOwn(msg.nrchkb, 'plugins'))
            return applyPayload(msg)

        const { plugins, ...metadata } = msg.nrchkb
        const reply = { ...msg, nrchkb: metadata }
        const { payload } = msg
        if (
            payload !== undefined &&
            (!payload || typeof payload !== 'object' || Array.isArray(payload))
        ) {
            node.error('Expected a characteristic object in msg.payload', reply)
            return
        }
        const write = async () => {
            const pending: Promise<void>[] = []
            // Context is consumed by the ordinary input path. Keep it in the reply.
            applyPayload({ topic: msg.topic, payload: { ...payload } }, pending)
            const writes = await Promise.allSettled(pending)
            for (const result of writes)
                if (result.status === 'rejected') throw result.reason
        }
        void pluginInput(
            node,
            plugins,
            payload === undefined ? undefined : write
        )
            .then(({ results, errors }) => {
                if (node.nrchkbClosing) return
                metadata.results = results
                for (const error of errors) node.error(error, reply)
                const index =
                    (isLegacyOutputMode() ? 2 : 1) +
                    Number(node.config.serviceName === 'Camera')
                node.send([...Array(index).fill(null), reply])
            })
            .catch((error) => {
                if (!node.nrchkbClosing) node.error(String(error), reply)
            })
    }

    const removeCharacteristicListeners = (service?: Service) => {
        const characteristics =
            service?.characteristics.concat(service.optionalCharacteristics) ??
            []
        for (const characteristic of characteristics) {
            if (node.onCharacteristicGet) {
                characteristic.removeListener('get', node.onCharacteristicGet)
            }
            if (node.onCharacteristicSet) {
                characteristic.removeListener('set', node.onCharacteristicSet)
            }
            if (node.onCharacteristicChange) {
                characteristic.removeListener(
                    'change',
                    node.onCharacteristicChange
                )
            }
        }
    }

    const onClose = async (removed: boolean, done: () => void) => {
        const store = node.stateChannel ? undefined : valueStore(node.RED)
        if (removed) store?.remove(node.id)
        const flushed = store?.flush()
        node.nrchkbClosing = true
        const detached = detachPlugins(node, removed)
        if (detached) await detached

        if (node.waitForParentTimer) {
            clearTimeout(node.waitForParentTimer)
            node.waitForParentTimer = undefined
        }

        Object.values(node.publishTimers).forEach((timer) => {
            clearTimeout(timer)
        })
        node.publishTimers = {}
        removeCharacteristicListeners(node.service)

        if (node.config.isParent && node.accessory && node.onIdentify) {
            // remove identify listener to prevent errors with undefined values
            node.accessory.removeListener('identify', node.onIdentify)
        }

        try {
            if (node.cameraController)
                await releaseCameraController(node, removed)
            if (removed && node.accessory) {
                // This node has been deleted
                ServiceUtilsLegacy.removeAdaptiveLightingController()

                if (node.config.isParent) {
                    // remove accessory from the bridge
                    node.hostNode.host.removeBridgedAccessories([
                        node.accessory,
                    ])
                    await node.accessory.destroy()
                } else if (node.service && node.parentService) {
                    // only remove the service if it is not a parent
                    node.accessory.removeService(node.service)
                    notifyPlugins(node.accessory)
                    node.parentService.removeLinkedService(node.service)
                }
            }
        } catch (error) {
            log.error(`Service cleanup failed: ${error}`)
        } finally {
            // Clean up any pending status timeouts
            node.nodeStatusUtils.cleanup()

            if (flushed) await flushed
            done()
        }
    }

    const getOrCreate = async (
        accessory: Accessory,
        serviceInformation: {
            name: string
            UUID: string
            serviceName: string
            config: HAPService2ConfigType
        },
        parentService: Service
    ): Promise<Service> => {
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
                removeCharacteristicListeners(previous)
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
                node.supported =
                    characteristics.subscribeAndGetSupported(stream)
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

        const pluginEntries = parsePluginEntries(
            serviceInformation.config.plugins,
            log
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

        if (cameraService) {
            const previousService = accessory.services.find(
                (service) => service.subtype === serviceInformation.UUID
            )
            if (previousService && previousService !== cameraService) {
                ServiceUtilsLegacy.removeAdaptiveLightingController()
                accessory.removeService(previousService)
            }
            parentService?.addLinkedService(cameraService)
            return cameraService
        }

        const serviceName =
            serviceInformation.serviceName === 'Camera'
                ? 'CameraRTPStreamManagement'
                : serviceInformation.serviceName

        const ServiceConstructor = Service[serviceName]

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
            ServiceUtilsLegacy.removeAdaptiveLightingController()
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

        if (parentService) {
            if (service) {
                log.debug('... and linking service to parent.')
                parentService.addLinkedService(service)
            }
        }

        return service ?? newService
    }

    const waitForParent = () => {
        log.debug('Waiting for Parent Service')

        return new Promise((resolve) => {
            node.nodeStatusUtils.setStatus({
                fill: 'blue',
                shape: 'dot',
                text: 'Waiting for Parent Service',
            })

            const checkAndWait = () => {
                const parentNode: HAPService2NodeType = node.RED.nodes.getNode(
                    node.config.parentService
                ) as HAPService2NodeType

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

    const handleWaitForSetup = (
        config: HAPService2ConfigType,
        msg: Record<string, any>,
        resolve: (newConfig: HAPService2ConfigType) => void
    ) => {
        if (node.setupDone) {
            return
        }

        if (
            msg &&
            Object.hasOwn(msg, 'payload') &&
            msg.payload &&
            typeof msg.payload === 'object' &&
            Object.hasOwn(msg.payload, 'nrchkb') &&
            msg.payload.nrchkb &&
            typeof msg.payload.nrchkb === 'object' &&
            Object.hasOwn(msg.payload.nrchkb, 'setup')
        ) {
            node.setupDone = true

            const newConfig = {
                ...config,
                ...msg.payload.nrchkb.setup,
            }

            node.removeListener('input', node.handleWaitForSetup)

            resolve(newConfig)
        } else {
            log.error(
                'Invalid message (required {"payload":{"nrchkb":{"setup":{}}}})'
            )
        }
    }

    return {
        getOrCreate,
        onCharacteristicGet,
        onCharacteristicSet,
        onCharacteristicChange,
        onInput,
        onClose,
        waitForParent,
        handleWaitForSetup,
        configureAdaptiveLightning:
            ServiceUtilsLegacy.configureAdaptiveLightning,
    }
}

export = buildServiceUtils2
