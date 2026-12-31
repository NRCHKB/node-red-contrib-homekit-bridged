import { Characteristic, Perms } from '@homebridge/hap-nodejs'
import type express from 'express'
import EveCharacteristics from '../hap/eve-app/EveCharacteristics'
import { refreshChildHosts } from '../runtime/ChildHost'
import { Storage } from '../Storage'
import type CustomCharacteristicType from '../types/CustomCharacteristicType'
import type HAPServiceConfigType from '../types/HAPServiceConfigType'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import { type ApiContext } from './context'
export async function registerCharacteristics(ctx: ApiContext) {
    const { RED } = ctx
    const registeredCustomCharacteristicKeys = new Set<string>()
    const getCustomCharacteristics = async () => {
        try {
            const value = await Storage.loadCustomCharacteristics()

            ctx.log.trace('loadCustomCharacteristics()')
            ctx.log.trace(value)

            if (Array.isArray(value)) {
                return value
            } else {
                ctx.log.debug(
                    'customCharacteristics is not Array, returning empty value'
                )
                return EveCharacteristics
            }
        } catch (error) {
            ctx.log.error(
                `Failed to get customCharacteristics in nrchkbStorage due to ${error}`
            )
            return EveCharacteristics
        }
    }

    const characteristicNameToKey = (name: string) => {
        return name.replace(/\s+/g, '')
    }

    const toNumber = (value: any, optional = undefined) => {
        const num = Number(value)
        if (Number.isNaN(num)) {
            return optional
        } else return num
    }

    const rebindCharacteristicListeners = (
        characteristic: Characteristic,
        serviceNode: HAPServiceNodeType
    ) => {
        characteristic.removeListener('get', serviceNode.onCharacteristicGet)
        characteristic.removeListener('set', serviceNode.onCharacteristicSet)
        characteristic.removeListener(
            'change',
            serviceNode.onCharacteristicChange
        )

        characteristic.on('get', serviceNode.onCharacteristicGet)
        characteristic.on('set', serviceNode.onCharacteristicSet)
        characteristic.on('change', serviceNode.onCharacteristicChange)
    }

    const refreshCustomCharacteristics = (
        customCharacteristics: CustomCharacteristicType[]
    ) => {
        ctx.log.debug('Refreshing Custom Characteristics')

        const customCharacteristicKeys = new Set<string>()

        customCharacteristics.forEach(({ name, UUID, ...props }) => {
            if (UUID && name) {
                const key = characteristicNameToKey(name)

                ctx.log.debug(
                    `Adding Custom Characteristic ${name} using key ${key}`
                )

                if (customCharacteristicKeys.has(key)) {
                    ctx.log.error(
                        `Cannot add ${name}. Another Custom Characteristic already defined using key ${key}`
                    )
                    return
                }

                const validatedProps = { ...props }
                if (validatedProps.validValues?.length === 0) {
                    validatedProps.validValues = undefined
                }
                if (validatedProps.validValueRanges?.length) {
                    const [minRange, maxRange] = validatedProps.validValueRanges

                    if (minRange === undefined || maxRange === undefined) {
                        validatedProps.validValueRanges = undefined
                    } else {
                        const minRangeNumber = Number(minRange)
                        const maxRangeNumber = Number(maxRange)

                        if (
                            Number.isNaN(minRangeNumber) ||
                            Number.isNaN(maxRangeNumber)
                        ) {
                            validatedProps.validValueRanges = undefined
                        } else {
                            validatedProps.validValueRanges = [
                                minRangeNumber,
                                maxRangeNumber,
                            ]
                        }
                    }
                }
                if (validatedProps.adminOnlyAccess?.length === 0) {
                    validatedProps.adminOnlyAccess = undefined
                }
                if (validatedProps.minValue !== undefined) {
                    validatedProps.minValue = toNumber(validatedProps.minValue)
                }
                if (validatedProps.maxValue !== undefined) {
                    validatedProps.maxValue = toNumber(validatedProps.maxValue)
                }
                if (validatedProps.minStep !== undefined) {
                    validatedProps.minStep = toNumber(validatedProps.minStep)
                }

                class CustomCharacteristic extends Characteristic {
                    static readonly UUID: string = UUID!

                    constructor() {
                        super(name!, CustomCharacteristic.UUID, {
                            ...validatedProps,
                            perms: validatedProps.perms ?? [
                                Perms.PAIRED_READ,
                                Perms.PAIRED_WRITE,
                                Perms.NOTIFY,
                            ],
                        })

                        this.value = this.getDefaultValue()
                    }
                }

                Object.defineProperty(CustomCharacteristic, 'name', {
                    value: key,
                    configurable: true,
                })
                Object.defineProperty(Characteristic, key, {
                    value: CustomCharacteristic,
                    configurable: true,
                })

                customCharacteristicKeys.add(key)
            }
        })

        registeredCustomCharacteristicKeys.forEach((key) => {
            if (customCharacteristicKeys.has(key)) {
                return
            }

            ctx.log.debug(`Removing stale Custom Characteristic ${key}`)
            delete (Characteristic as unknown as Record<string, unknown>)[key]
            registeredCustomCharacteristicKeys.delete(key)
        })

        customCharacteristicKeys.forEach((key) => {
            registeredCustomCharacteristicKeys.add(key)
        })

        new Promise((resolve) => {
            const isRedInitialized = () => {
                try {
                    RED.nodes.eachNode(() => {
                        return
                    })
                    resolve(true)
                } catch (_) {
                    ctx.log.debug('Waiting for RED to be initialized')
                    setTimeout(isRedInitialized, 1000)
                }
            }

            isRedInitialized()
        })
            .then(() => {
                refreshChildHosts(RED)
                RED.nodes.eachNode((node) => {
                    if (
                        node.type === 'homekit-service' ||
                        node.type === 'homekit-service2'
                    ) {
                        const serviceNodeConfig = node as HAPServiceConfigType

                        const serviceNode = RED.nodes.getNode(
                            serviceNodeConfig.id
                        ) as HAPServiceNodeType

                        if (serviceNode?.hostNode?.childProcess) return

                        if (
                            serviceNode?.characteristicProperties &&
                            serviceNode.service
                        ) {
                            for (const key in serviceNode.characteristicProperties) {
                                if (customCharacteristicKeys.has(key)) {
                                    const characteristic = serviceNode.service
                                        .getCharacteristic(
                                            // @ts-expect-error Custom constructors are registered dynamically.
                                            Characteristic[key]
                                        )
                                        .setProps(
                                            serviceNode
                                                .characteristicProperties[key]
                                        )
                                    serviceNode.bindState?.(key, characteristic)
                                    serviceNode.supported.add(key)
                                    rebindCharacteristicListeners(
                                        characteristic,
                                        serviceNode
                                    )
                                }
                            }
                        }
                    }
                })
            })
            .catch((error) => {
                ctx.log.error(
                    `Custom characteristic listener refresh failed: ${error}`
                )
            })
    }

    ctx.log.debug('Initialize NRCHKBCustomCharacteristicsAPI')

    getCustomCharacteristics()
        .then((value) => refreshCustomCharacteristics(value))
        .catch((error) => {
            ctx.log.error(
                `Custom characteristic initialization failed: ${error}`
            )
        })

    // Retrieve NRCHKB version
    RED.httpAdmin.get(
        '/nrchkb/config',
        RED.auth.needsPermission('nrchkb.read'),
        async (_req: express.Request, res: express.Response) => {
            res.setHeader('Content-Type', 'application/json')
            res.json({
                customCharacteristics: await getCustomCharacteristics(),
            })
        }
    )

    // Change NRCHKB version
    RED.httpAdmin.post(
        '/nrchkb/config',
        RED.auth.needsPermission('nrchkb.write'),
        async (req: express.Request, res: express.Response) => {
            const customCharacteristics: CustomCharacteristicType[] =
                req.body.customCharacteristics || EveCharacteristics

            Storage.saveCustomCharacteristics(customCharacteristics)
                .then(() => {
                    refreshCustomCharacteristics(customCharacteristics)
                    res.sendStatus(200)
                })
                .catch((error) => {
                    ctx.log.error(error)
                    res.sendStatus(500)
                })
        }
    )
}
