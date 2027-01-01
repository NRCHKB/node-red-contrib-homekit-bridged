import {
    Characteristic,
    type CharacteristicProps,
    type Service,
} from '@homebridge/hap-nodejs'
import {
    capture,
    configureState,
    type Policy,
    unavailable,
    waiting,
} from '../runtime/CharacteristicState'
import { recordHapRequest } from '../telemetry/MessageCounters'

import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import { scopedLogger } from './LogUtils'

const ENV_VAR_REGEX = /\${(.*?)}/g
const flowRequestListeners = new WeakSet<object>()

// HAP uses the same one-shot callback for every legacy listener.
// The flow can observe RTP requests while the camera controller responds.
const controllerHandlesStreamRequest = (
    characteristic: Characteristic,
    event: 'get' | 'set'
) =>
    (characteristic.UUID === Characteristic.SetupEndpoints.UUID ||
        characteristic.UUID ===
            Characteristic.SelectedRTPStreamConfiguration.UUID) &&
    characteristic
        .listeners(event)
        .some((listener) => !flowRequestListeners.has(listener))

type CharacteristicConfig = {
    characteristicProperties?: string
}

type ServiceUtilsFactory<Node extends HAPServiceNodeType> = (node: Node) => {
    onCharacteristicGet:
        | HAPServiceNodeType['onCharacteristicGet']
        | ((
              allCharacteristics: Characteristic[]
          ) => HAPServiceNodeType['onCharacteristicGet'])
    onCharacteristicSet: (
        allCharacteristics: Characteristic[]
    ) => HAPServiceNodeType['onCharacteristicSet']
    onCharacteristicChange: (
        allCharacteristics: Characteristic[]
    ) => HAPServiceNodeType['onCharacteristicChange']
}

const buildCharacteristicUtilsBase = <
    Config extends CharacteristicConfig,
    Node extends HAPServiceNodeType,
>(
    node: Node,
    serviceUtilsFactory: ServiceUtilsFactory<Node>,
    options: {
        getHandlerUsesCharacteristics: boolean
    }
) => {
    const log = scopedLogger(
        'NRCHKB',
        'CharacteristicUtils',
        node.config.name,
        node
    )
    const ServiceUtils = serviceUtilsFactory(node)

    const policies = new Map<Characteristic, Policy>()
    const missing = new Map<string, Policy>()
    let validConfig = true
    const load = (
        service: Service,
        config: Config
    ): { [key: string]: CharacteristicProps } => {
        validConfig = true
        policies.clear()
        missing.clear()
        node.bindState = undefined
        let characteristicProperties: {
            [key: string]: CharacteristicProps
        } = {}

        if (
            config.characteristicProperties &&
            config.characteristicProperties.length > 0
        ) {
            try {
                characteristicProperties = JSON.parse(
                    config.characteristicProperties.replace(
                        ENV_VAR_REGEX,
                        (_, envName) =>
                            node.RED.util.evaluateNodeProperty(
                                envName,
                                'env',
                                node,
                                {}
                            )
                    )
                )
                if (
                    !characteristicProperties ||
                    Array.isArray(characteristicProperties) ||
                    typeof characteristicProperties !== 'object'
                )
                    throw Error()
            } catch {
                validConfig = false
                log.error(
                    'Invalid characteristicProperties JSON, ignoring custom properties'
                )
                node.nodeStatusUtils.setStatus({
                    fill: 'red',
                    shape: 'ring',
                    text: 'Invalid characteristic properties',
                })
                return {}
            }

            // Configure custom characteristic properties
            for (const key in characteristicProperties) {
                if (!Object.hasOwn(characteristicProperties, key)) continue

                const props = characteristicProperties[
                    key
                ] as CharacteristicProps & {
                    _nrchkb?: Policy
                }
                if (
                    !props ||
                    typeof props !== 'object' ||
                    Array.isArray(props)
                ) {
                    validConfig = false
                    delete characteristicProperties[key]
                    continue
                }
                const policy = props._nrchkb
                delete props._nrchkb
                const ctor = (Characteristic as any)[key]
                if (!ctor?.UUID) {
                    if (policy !== undefined) missing.set(key, policy)
                    continue
                }
                const characteristic = service.getCharacteristic(ctor)
                if (characteristic) {
                    try {
                        characteristic.setProps(props)
                    } catch {
                        validConfig = false
                        node.warn('Ignoring invalid HAP properties for ' + key)
                        delete characteristicProperties[key]
                        continue
                    }
                    if (policy !== undefined)
                        policies.set(characteristic, policy)
                }
            }
        }

        return characteristicProperties
    }

    const subscribeAndGetSupported = (service: Service) => {
        const supported = new Set<string>()

        const allCharacteristics = service.characteristics.concat(
            service.optionalCharacteristics
        )

        // Listen to characteristic events and store the listener functions
        // to be able to remove them later
        const onGet = options.getHandlerUsesCharacteristics
            ? (
                  ServiceUtils.onCharacteristicGet as (
                      allCharacteristics: Characteristic[]
                  ) => HAPServiceNodeType['onCharacteristicGet']
              )(service.characteristics)
            : (ServiceUtils.onCharacteristicGet as HAPServiceNodeType['onCharacteristicGet'])
        const onSet = ServiceUtils.onCharacteristicSet(service.characteristics)
        const hasState = !!(policies.size || missing.size)
        node.onCharacteristicGet = function (callback, context, connection) {
            if (connection) recordHapRequest?.()
            if (hasState && waiting(this)) {
                callback?.(unavailable())
                return
            }
            onGet.call(
                this,
                controllerHandlesStreamRequest(this, 'get')
                    ? undefined
                    : callback,
                context,
                connection
            )
        }
        node.onCharacteristicSet = function (
            value,
            callback,
            context,
            connection
        ) {
            if (connection) recordHapRequest?.()
            onSet.call(
                this,
                value,
                controllerHandlesStreamRequest(this, 'set')
                    ? undefined
                    : callback,
                context,
                connection
            )
        }
        flowRequestListeners.add(node.onCharacteristicGet)
        flowRequestListeners.add(node.onCharacteristicSet)
        const onChange = ServiceUtils.onCharacteristicChange(
            service.characteristics
        )
        node.onCharacteristicChange = !hasState
            ? onChange
            : function (change) {
                  capture(this, change.newValue)
                  onChange.call(this, change)
              }

        allCharacteristics.forEach((characteristic) => {
            const cKey = characteristic.constructor.name

            supported.add(cKey)

            characteristic.on('get', node.onCharacteristicGet)
            characteristic.on('set', node.onCharacteristicSet)
            characteristic.on('change', node.onCharacteristicChange)

            //Allow for negative temperatures
            if (
                characteristic.displayName === 'Current Temperature' &&
                (!policies.has(characteristic) ||
                    node.characteristicProperties?.CurrentTemperature
                        ?.minValue === undefined)
            ) {
                characteristic.props.minValue = -100
            }
        })

        const configure = () =>
            configureState(
                node,
                service,
                policies,
                validConfig && !missing.size
            )
        if (missing.size)
            node.bindState = (key, c) => {
                const policy = missing.get(key)
                if (policy === undefined) return
                missing.delete(key)
                policies.set(c, policy)
                configure()
            }
        configure()
        return supported
    }

    return {
        load,
        subscribeAndGetSupported,
    }
}

export = buildCharacteristicUtilsBase
