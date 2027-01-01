import * as os from 'node:os'
import { Characteristic } from '@homebridge/hap-nodejs'
import type { NodeAPI } from 'node-red'
import { listPlugins } from '../../plugins/registry'
import { NRCHKB_NODE_TYPES } from '../../shared/NodeTypes'
import EveCharacteristics from '../hap/eve-app/EveCharacteristics'
import type {
    TelemetryBucket,
    TelemetryCandidateProperties,
    TelemetryLogger,
    TelemetryScopes,
} from './types'

type FlowNode = {
    type: string
    pluginId?: unknown
    serviceName?: unknown
    characteristicProperties?: unknown
    plugins?: unknown
}

const SERVICE_NODE_TYPES = new Set(['homekit-service', 'homekit-service2'])

const BUILT_IN_EVE_KEYS = new Set<string>([
    ...EveCharacteristics.map((c) => c.name?.replace(/\s+/g, '')).filter(
        (name): name is string => Boolean(name)
    ),
    'EveS2R1',
    'EveS2R2',
    'EveS2W1',
    'EveS2W2',
])

export const bucketMessageCount = (count: number): TelemetryBucket => {
    const value = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
    if (value === 0) return '0'
    if (value <= 100) return '1-100'
    if (value <= 1000) return '101-1k'
    if (value <= 10000) return '1k-10k'
    if (value <= 100000) return '10k-100k'
    return '100k+'
}

export const classifyCharacteristicKey = (key: string): string => {
    if (BUILT_IN_EVE_KEYS.has(key)) return key
    const descriptor = Object.getOwnPropertyDescriptor(Characteristic, key)
    if (descriptor?.enumerable) {
        return key
    }
    return 'Custom'
}

const increment = (map: Record<string, number>, key: string, amount = 1) => {
    map[key] = (map[key] ?? 0) + amount
}

const parseJsonObject = (raw: unknown): Record<string, unknown> | undefined => {
    if (!raw) return undefined
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as Record<string, unknown>
    }
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw)
            if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed)
            ) {
                return parsed as Record<string, unknown>
            }
        } catch {
            return undefined
        }
    }
    return undefined
}

const parseJsonArray = (raw: unknown): unknown[] => {
    if (Array.isArray(raw)) return raw
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw)
            return Array.isArray(parsed) ? parsed : []
        } catch {
            return []
        }
    }
    return []
}

export function collectUsage(
    RED: NodeAPI,
    nrchkbVersion: string,
    log: TelemetryLogger,
    scopes: TelemetryScopes,
    counters?: { hapEvents: number; flowMessages: number }
): TelemetryCandidateProperties {
    const nodes: Record<string, number> = {}
    const services: Record<string, number> = {}
    const characteristics: Record<string, number> = {}
    const usedPlugins: Record<string, number> = {}

    const pluginVersionById = new Map<string, string>()
    try {
        if (scopes.used_plugins)
            for (const plugin of listPlugins()) {
                pluginVersionById.set(
                    plugin.metadata.id,
                    plugin.metadata.version
                )
            }
    } catch {
        // Plugin registry may be uninitialized in minimal test harnesses.
    }

    const recordPlugin = (pluginId: unknown) => {
        if (typeof pluginId !== 'string' || !pluginId.trim()) return
        const id = pluginId.trim()
        const version = pluginVersionById.get(id) ?? 'unknown'
        increment(usedPlugins, `${id}@${version}`)
    }

    try {
        if (scopes.used_plugins || scopes.usage_counts)
            RED.nodes?.eachNode?.((node: FlowNode) => {
                const type = node?.type
                if (typeof type !== 'string') return
                if (scopes.usage_counts && NRCHKB_NODE_TYPES.has(type)) {
                    increment(nodes, type)
                }

                if (scopes.used_plugins && type === 'homekit-plugin-instance') {
                    recordPlugin(node.pluginId)
                }

                if (SERVICE_NODE_TYPES.has(type)) {
                    if (scopes.usage_counts) {
                        if (
                            typeof node.serviceName === 'string' &&
                            node.serviceName.trim()
                        ) {
                            increment(services, node.serviceName.trim())
                        }

                        const props = parseJsonObject(
                            node.characteristicProperties
                        )
                        if (props) {
                            for (const key of Object.keys(props)) {
                                increment(
                                    characteristics,
                                    classifyCharacteristicKey(key)
                                )
                            }
                        }
                    }
                    if (!scopes.used_plugins) return
                    const inlinePlugins = parseJsonArray(node.plugins)
                    for (const entry of inlinePlugins) {
                        if (entry && typeof entry === 'object') {
                            recordPlugin((entry as Record<string, unknown>).id)
                        }
                    }
                }
            })
    } catch (error) {
        log.debug(`Failed to scan flows for telemetry: ${error}`)
    }

    const candidate: TelemetryCandidateProperties = {
        nrchkb_version: nrchkbVersion,
        env: scopes.runtime_env ? collectEnvironment(RED) : undefined,
        nodes,
        services,
        characteristics,
        used_plugins: usedPlugins,
    }

    if (counters) {
        candidate.daily_hap_events_bucket = bucketMessageCount(
            counters.hapEvents
        )
        candidate.daily_flow_messages_bucket = bucketMessageCount(
            counters.flowMessages
        )
    }

    return candidate
}

function collectEnvironment(RED: NodeAPI) {
    const nodeMajor = process.versions.node.split('.')[0] ?? '0'
    let nodeRedVersion = 'unknown'
    try {
        const rawVersion = (
            RED as unknown as { version?: () => string }
        ).version?.()
        if (typeof rawVersion === 'string' && rawVersion.trim()) {
            nodeRedVersion = rawVersion.trim()
        }
    } catch {
        // Ignore missing version API.
    }

    return {
        node: `${nodeMajor}.x`,
        node_red: nodeRedVersion,
        platform: `${os.platform()}/${os.arch()}`,
    }
}
