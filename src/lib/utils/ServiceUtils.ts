import {
    type Accessory,
    type ActiveAdaptiveLightingTransition,
    AdaptiveLightingController,
    AdaptiveLightingControllerMode,
    type AdaptiveLightingOptions,
    type Characteristic,
    type CharacteristicChange,
    type CharacteristicGetCallback,
    type CharacteristicSetCallback,
    type CharacteristicValue,
    HAPStatus,
    HapStatusError,
    type Service,
} from '@homebridge/hap-nodejs'
import { configureCamera } from '../camera/CameraControl'
import type { HAPConnection } from '../hap/hap-nodejs'
import NRCHKBError from '../NRCHKBError'
import {
    characteristicInput,
    describeContext,
} from '../runtime/CharacteristicInput'
import {
    serviceLifecycle,
    updateServiceStatus,
} from '../runtime/ServiceLifecycle'
import { createServiceCloseHandler } from '../runtime/ServiceSubscriptions'
import type HAPServiceConfigType from '../types/HAPServiceConfigType'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import { scopedLogger } from './LogUtils'

const buildAdaptiveLightingOptions = (
    config: Pick<
        HAPServiceConfigType,
        | 'adaptiveLightingOptionsMode'
        | 'adaptiveLightingOptionsCustomTemperatureAdjustment'
    >
): AdaptiveLightingOptions => ({
    controllerMode:
        config.adaptiveLightingOptionsMode !== undefined
            ? +config.adaptiveLightingOptionsMode
            : AdaptiveLightingControllerMode.AUTOMATIC,
    customTemperatureAdjustment:
        config.adaptiveLightingOptionsCustomTemperatureAdjustment !== undefined
            ? +config.adaptiveLightingOptionsCustomTemperatureAdjustment
            : undefined,
})

const buildServiceUtils = (node: HAPServiceNodeType) => {
    const log = scopedLogger('NRCHKB', 'ServiceUtils', node.config.name, node)

    const { Service, Characteristic } = require('@homebridge/hap-nodejs')

    const prepareHapData = (context?: any, connection?: HAPConnection) => {
        const hap: { [key: string]: any } = {}

        if (connection) {
            hap.session = {
                sessionID: connection.sessionID,
                username: connection.username,
                remoteAddress: connection.remoteAddress,
                localAddress: connection.localAddress,
                httpPort: connection.remotePort,
            }

            hap.context = {}
        }

        if (context) {
            hap.context = context
        }

        return hap
    }

    const onCharacteristicGet = function (
        this: Characteristic,
        callback: CharacteristicGetCallback | undefined,
        context: any,
        connection?: HAPConnection
    ) {
        const reachability = (node.parentNode ?? node).reachable

        log.debug(
            `onCharacteristicGet with status: ${this.statusCode}, value: ${this.value}, reachability is ${reachability} with context ${describeContext(context)} on connection ${connection?.sessionID}`
        )

        if (callback) {
            try {
                callback(
                    (node.parentNode ?? node).reachable
                        ? null
                        : new HapStatusError(
                              HAPStatus.SERVICE_COMMUNICATION_FAILURE
                          ),
                    this.value
                )
            } catch (_) {}
        }
    }

    const onValueChange = function (
        this: Characteristic,
        allCharacteristics: Characteristic[],
        outputNumber: number,
        { oldValue, newValue, context }: any,
        connection?: HAPConnection
    ) {
        const topic = node.config.topic ? node.config.topic : node.topic_in
        const msg: {
            payload: { [key: string]: any }
            hap: any
            name?: string
            topic: string
        } = { payload: {}, hap: {}, name: node.name, topic: topic }
        const key = this.constructor.name

        msg.payload[key] = newValue

        msg.hap = prepareHapData(context, connection)
        const allChars: { [key: string]: any } = {}
        for (const singleChar of allCharacteristics) {
            const cKey = singleChar.constructor.name
            allChars[cKey] = singleChar.value
        }
        msg.hap.allChars = allChars

        if (oldValue !== undefined) {
            msg.hap.oldValue = oldValue
        }

        msg.hap.reachable = updateServiceStatus(node, `${key}: ${newValue}`)
        if (msg.hap.reachable !== false) msg.hap.newValue = newValue
        log.debug(`${node.name} received ${key} : ${newValue}`)

        if (
            connection ||
            context ||
            node.hostNode.config.allowMessagePassthrough
        ) {
            if (outputNumber === 0) {
                node.send(msg)
            } else if (outputNumber === 1) {
                node.send([null, msg])
            }
        }
    }

    const onCharacteristicSet = (allCharacteristics: Characteristic[]) =>
        function (
            this: Characteristic,
            newValue: CharacteristicValue,
            callback: CharacteristicSetCallback | undefined,
            context: any,
            connection?: HAPConnection
        ) {
            const reachability = (node.parentNode ?? node).reachable

            log.debug(
                `onCharacteristicSet with status: ${this.statusCode}, value: ${this.value}, reachability is ${reachability} with context ${describeContext(context)} on connection ${connection?.sessionID}`
            )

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

            onValueChange.call(
                this,
                allCharacteristics,
                1,
                {
                    newValue,
                    context,
                },
                connection
            )
        }

    const onCharacteristicChange = (allCharacteristics: Characteristic[]) =>
        function (this: Characteristic, change: CharacteristicChange) {
            const { oldValue, newValue, context, originator, reason } = change

            log.debug(
                `onCharacteristicChange with reason: ${reason}, oldValue: ${oldValue}, newValue: ${newValue}, reachability is ${(node.parentNode ?? node).reachable} with context ${describeContext(context)} on connection ${originator?.sessionID}`
            )

            if (oldValue !== newValue) {
                onValueChange.call(
                    this,
                    allCharacteristics,
                    0,
                    {
                        oldValue,
                        newValue,
                        context,
                    },
                    originator
                )
            }
        }

    const input = characteristicInput(node, log)
    const onInput = (msg: Record<string, any>) => {
        if (input.matchesTopic(msg)) input.applyPayload(msg)
    }

    // A deleted or replaced service takes its Adaptive Lighting controller with
    // it, otherwise a running host would hold the controller and this node until
    // it restarts. removeController() stops the transition and purges its data.
    const removeAdaptiveLightingController = () => {
        const controller = node.hostNode?.adaptiveLightingControllers?.get(
            node.id
        )

        if (!controller) {
            return
        }

        node.hostNode.adaptiveLightingControllers.delete(node.id)

        try {
            node.accessory.removeController(controller)
        } catch (error) {
            log.debug(
                `Failed to remove Adaptive Lighting controller due to ${error}`
            )
        }
    }

    const onClose = createServiceCloseHandler(
        node,
        log,
        removeAdaptiveLightingController
    )

    const getOrCreate = (
        accessory: Accessory,
        serviceInformation: {
            name: string
            UUID: string
            serviceName: string
            config: HAPServiceConfigType
        },
        parentService: Service
    ): Service => {
        if (serviceInformation.serviceName === 'CameraControl') {
            let service: Service | undefined = accessory.services.find(
                (service) => {
                    return (
                        service.UUID === Service.CameraRTPStreamManagement.UUID
                    )
                }
            )

            if (!service) {
                configureCameraSource(accessory, serviceInformation.config)
                service = accessory.services.find((service) => {
                    return (
                        service.UUID === Service.CameraRTPStreamManagement.UUID
                    )
                })
            }

            if (!service) {
                throw new NRCHKBError(
                    'Failed to configure CameraControl service.'
                )
            }

            return service
        }

        return lifecycle.ensureService(
            accessory,
            serviceInformation,
            parentService
        )
    }

    const configureCameraSource = (
        accessory: Accessory,
        config: HAPServiceConfigType
    ) => {
        if (config.cameraConfigSource) {
            log.debug('Configuring Camera Source')

            if (!config.cameraConfigVideoProcessor) {
                log.error(
                    'Missing configuration for CameraControl: videoProcessor cannot be empty!'
                )
            } else {
                configureCamera(accessory, config, node)
            }
        } else {
            log.error('Missing configuration for CameraControl.')
        }
    }

    const lifecycle = serviceLifecycle(
        node,
        log,
        removeAdaptiveLightingController
    )
    const configureAdaptiveLightning = () => {
        if (
            node.service.UUID === Service.Lightbulb.UUID &&
            node.config.adaptiveLightingOptionsEnable
        ) {
            try {
                node.service.getCharacteristic(Characteristic.Brightness)
                node.service.getCharacteristic(Characteristic.ColorTemperature)

                const options = buildAdaptiveLightingOptions(node.config)

                log.trace(`Configuring Adaptive Lighting with options:`)
                log.trace(JSON.stringify(options))

                const adaptiveLightingController =
                    new AdaptiveLightingController(node.service, options)

                adaptiveLightingController.on('update', () => {
                    const activeAdaptiveLightingTransition: Partial<ActiveAdaptiveLightingTransition> =
                        {
                            transitionStartMillis:
                                adaptiveLightingController.getAdaptiveLightingStartTimeOfTransition(),
                            timeMillisOffset:
                                adaptiveLightingController.getAdaptiveLightingTimeOffset(),
                            transitionCurve:
                                adaptiveLightingController.getAdaptiveLightingTransitionCurve(),
                            brightnessAdjustmentRange:
                                adaptiveLightingController.getAdaptiveLightingBrightnessMultiplierRange(),
                            updateInterval:
                                adaptiveLightingController.getAdaptiveLightingUpdateInterval(),
                            notifyIntervalThreshold:
                                adaptiveLightingController.getAdaptiveLightingNotifyIntervalThreshold(),
                        }
                    node.send({
                        payload: {
                            AdaptiveLightingController: {
                                event: 'update',
                                data: activeAdaptiveLightingTransition,
                            },
                        },
                    })
                })
                adaptiveLightingController.on('disable', () => {
                    node.send({
                        payload: {
                            AdaptiveLightingController: {
                                event: 'disable',
                            },
                        },
                    })
                })

                node.accessory.configureController(adaptiveLightingController)

                node.adaptiveLightingController = adaptiveLightingController
                node.hostNode.adaptiveLightingControllers?.set(
                    node.id,
                    adaptiveLightingController
                )
            } catch (error) {
                log.error(
                    `Failed to configure Adaptive Lightning due to ${error}`
                )
            }
        }
    }

    return {
        getOrCreate,
        onCharacteristicGet,
        onCharacteristicSet,
        onCharacteristicChange,
        onInput,
        onClose,
        removeAdaptiveLightingController,
        ...lifecycle,
        configureAdaptiveLightning,
    }
}
;(
    buildServiceUtils as typeof buildServiceUtils & {
        buildAdaptiveLightingOptions: typeof buildAdaptiveLightingOptions
    }
).buildAdaptiveLightingOptions = buildAdaptiveLightingOptions

export = buildServiceUtils
