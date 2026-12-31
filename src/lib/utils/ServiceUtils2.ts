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
import { registerEmbeddedPlugins } from '../../plugins/embedded'
import { registerNodeRedPlugins } from '../../plugins/registry'
import {
    detachPlugins,
    notifyPlugins,
    pluginInput,
} from '../../plugins/runtime'
import { portsFor } from '../../shared/ServicePorts'
import type {
    HAPConnection,
    HAPUsername,
    SessionIdentifier,
} from '../hap/hap-nodejs'
import {
    characteristicInput,
    describeContext,
} from '../runtime/CharacteristicInput'
import { updateServiceStatus } from '../runtime/ServiceLifecycle'
import { createServiceCloseHandler } from '../runtime/ServiceSubscriptions'
import { Storage } from '../Storage'
import type HAPService2ConfigType from '../types/HAPService2ConfigType'
import type HAPService2NodeType from '../types/HAPService2NodeType'
import { scopedLogger } from './LogUtils'
import { attachPlugins } from './PluginAttachment'

import buildServiceUtils = require('./ServiceUtils')

// register once in the application

registerEmbeddedPlugins()

const buildServiceUtils2 = (node: HAPService2NodeType) => {
    const log = scopedLogger('NRCHKB', 'ServiceUtils2', node.config.name, node)

    registerNodeRedPlugins(node.RED)

    const ServiceUtilsLegacy = buildServiceUtils(node)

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
        payload?: Record<string, CharacteristicValue>
        hap?: {
            context?: Record<string, unknown>
            oldValue?: CharacteristicValue
            newValue?: CharacteristicValue
            reachable?: boolean
            event?: HAPServiceNodeEvent
            session?: {
                sessionID?: SessionIdentifier
                username?: HAPUsername
                remoteAddress?: string
                localAddress?: string
                httpPort?: number
            }
            allChars: Record<string, CharacteristicValue | null>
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

        msg.hap.reachable = updateServiceStatus(
            node,
            `[${eventObject.name}] ${key}${newValue !== undefined ? `: ${newValue}` : ''}`
        )
        if (msg.hap.reachable !== false) msg.hap.newValue = newValue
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

    const input = characteristicInput(node, log, {
        unavailable: (c) => notifyPlugins(node.accessory, c),
        handleCallback(key, value, reject) {
            if (
                isLegacyOutputMode() ||
                !node.config.useEventCallback ||
                !Storage.uuid4Validate(key)
            )
                return false
            const callback = Storage.loadCallback(key)
            if (callback) callback.callback(value)
            else reject('Callback ' + key + ' timeout')
            return true
        },
    })
    const onInput = (msg: HAPServiceMessage) => {
        if (!input.matchesTopic(msg)) return
        if (!msg.nrchkb || !Object.hasOwn(msg.nrchkb, 'plugins'))
            return input.applyPayload(msg)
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

        const write = () =>
            input.applyAndWait({ topic: msg.topic, payload: { ...payload } })
        void pluginInput(
            node,
            plugins,
            payload === undefined ? undefined : write
        )
            .then(({ results, errors }) => {
                if (node.nrchkbClosing) return
                metadata.results = results
                for (const error of errors) node.error(error, reply)
                const index = portsFor(node.config).length
                node.send([...Array(index).fill(null), reply])
            })
            .catch((error) => {
                if (!node.nrchkbClosing) node.error(String(error), reply)
            })
    }

    const onClose = createServiceCloseHandler(
        node,
        log,
        ServiceUtilsLegacy.removeAdaptiveLightingController,
        {
            detach(removed) {
                node.nrchkbClosing = true
                return detachPlugins(node, removed)
            },
            servicesChanged: () => notifyPlugins(node.accessory),
        }
    )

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
        const cameraService = await attachPlugins(
            node,
            log,
            accessory,
            serviceInformation
        )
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

        return ServiceUtilsLegacy.ensureService(
            accessory,
            { ...serviceInformation, serviceName },
            parentService
        )
    }
    return {
        getOrCreate,
        onCharacteristicGet,
        onCharacteristicSet,
        onCharacteristicChange,
        onInput,
        onClose,
        waitForParent: ServiceUtilsLegacy.waitForParent,
        handleWaitForSetup: ServiceUtilsLegacy.handleWaitForSetup,
        configureAdaptiveLightning:
            ServiceUtilsLegacy.configureAdaptiveLightning,
    }
}

export = buildServiceUtils2
