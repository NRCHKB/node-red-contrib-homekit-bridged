import {
    Characteristic,
    type CharacteristicValue,
} from '@homebridge/hap-nodejs'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import type { scopedLogger } from '../utils/LogUtils'
import { acceptInput, writeInput } from './CharacteristicState'

type Input = { payload?: Record<string, CharacteristicValue>; topic?: string }
type Options = {
    unavailable?: (characteristic: Characteristic) => void
    handleCallback?: (
        key: string,
        value: unknown,
        reject: (message: string) => void
    ) => boolean
}
export const describeContext = (context: unknown): string => {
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

export function characteristicInput(
    node: HAPServiceNodeType,
    log: ReturnType<typeof scopedLogger>,
    options: Options = {}
) {
    function matchesTopic(msg: Input) {
        const topic = node.config.topic ?? node.name
        if (node.config.filter && msg.topic !== topic) {
            log.debug(
                "msg.topic doesn't match configured value and filter is enabled. Dropping message."
            )
            return false
        }
        return true
    }

    function applyPayload(msg: Input, pending?: Promise<void>[]) {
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

        const rejectInput = (message: string) => {
            if (pending) pending.push(Promise.reject(new Error(message)))
            else log.error(message)
        }
        let context: unknown = null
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
                    options.handleCallback?.(key, msg.payload[key], rejectInput)
                )
                    continue
                if (
                    key === 'AdaptiveLightingController' &&
                    node.adaptiveLightingController
                ) {
                    const value = msg.payload?.[key]
                    const event =
                        value && typeof value === 'object' && 'event' in value
                            ? value.event
                            : undefined

                    if (event === 'disable') {
                        node.adaptiveLightingController?.disableAdaptiveLighting()
                    } else if (pending)
                        rejectInput('Unsupported Adaptive Lighting event')
                } else {
                    rejectInput(
                        `Instead of '${key}' try one of these characteristics: '${describeSupported(node.supported)}'`
                    )
                }
            } else {
                const value = msg.payload?.[key]
                const normalizedValue = value === 'NO_RESPONSE' ? false : value

                const parentNode = node.parentNode ?? node
                parentNode.reachable = value !== 'NO_RESPONSE'

                const ctor = (
                    Characteristic as unknown as Record<
                        string,
                        (new () => Characteristic) & { UUID: string }
                    >
                )[key]
                const characteristic = node.service.getCharacteristic(ctor)
                if (value === 'NO_RESPONSE')
                    options.unavailable?.(characteristic)
                if (pending) {
                    pending.push(
                        new Promise<void>((resolve, reject) => {
                            const done = (error: unknown) =>
                                error == null ? resolve() : reject(error)
                            if (
                                value !== 'NO_RESPONSE' &&
                                acceptInput(
                                    characteristic,
                                    normalizedValue,
                                    context,
                                    done
                                )
                            )
                                return
                            writeInput(
                                characteristic,
                                normalizedValue,
                                context,
                                done
                            )
                        })
                    )
                } else if (
                    value === 'NO_RESPONSE' ||
                    !acceptInput(characteristic, normalizedValue, context)
                ) {
                    if (context !== null)
                        characteristic.setValue(normalizedValue, context)
                    else characteristic.setValue(normalizedValue)
                }
            }
        }
    }

    async function applyAndWait(msg: Input) {
        const pending: Promise<void>[] = []
        try {
            applyPayload(msg, pending)
        } catch (error) {
            pending.push(Promise.reject(error))
        }
        const results = await Promise.allSettled(pending)
        for (const result of results)
            if (result.status === 'rejected') throw result.reason
    }
    return { matchesTopic, applyPayload, applyAndWait }
}
