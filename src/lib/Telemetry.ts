import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Characteristic } from '@homebridge/hap-nodejs'
import type { NodeAPI } from 'node-red'
import { PostHog } from 'posthog-node'
import { v4 as uuidv4 } from 'uuid'
import { listPlugins } from '../plugins/registry'
import EveCharacteristics from './hap/eve-app/EveCharacteristics'
import { scopedLoggerForLevel } from './utils/LogUtils'

export const TELEMETRY_CONSENT_VERSION = 1
export const TELEMETRY_EVENT = 'nrchkb_daily_telemetry'
export const TELEMETRY_POSTHOG_DOMAIN = 'eu.i.posthog.com'
export const TELEMETRY_POSTHOG_HOST = `https://${TELEMETRY_POSTHOG_DOMAIN}`
// Write-only PostHog Cloud EU project token (server-side only; never sent to browser).
const TELEMETRY_POSTHOG_API_KEY =
    'phc_nf6FuRpRCiBSkKjnCTaociJy8mkGWYjinCYGfdwXpcXy'
export const TELEMETRY_STATE_FILENAME = 'nrchkb-telemetry.json'

export const DAY_MS = 24 * 60 * 60 * 1000
export const HOUR_MS = 60 * 60 * 1000
export const SEND_TIMEOUT_MS = 5000
export const STARTUP_JITTER_MIN_MS = 5 * 60 * 1000
export const STARTUP_JITTER_MAX_MS = 60 * 60 * 1000

const NRCHKB_NODE_TYPES = new Set([
    'nrchkb',
    'homekit-bridge',
    'homekit-standalone',
    'homekit-service',
    'homekit-service2',
    'homekit-status',
    'homekit-plugin-instance',
    'homekit-unifi-controller',
])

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

export type TelemetryBucket =
    '0' | '1-100' | '101-1k' | '1k-10k' | '10k-100k' | '100k+'

export type TelemetryScopes = {
    nrchkb_version: boolean
    runtime_env: boolean
    usage_counts: boolean
    used_plugins: boolean
    daily_message_rate: boolean
}

export type TelemetryState = {
    revision: number
    decisionMade: boolean
    version: number
    distinct_id?: string
    lastSentAt?: string
    scopes: TelemetryScopes
}

export type TelemetryCandidateProperties = {
    nrchkb_version: string
    env: {
        node: string
        node_red: string
        platform: string
    }
    nodes: Record<string, number>
    services: Record<string, number>
    characteristics: Record<string, number>
    used_plugins: Record<string, number>
    daily_hap_events_bucket?: TelemetryBucket
    daily_flow_messages_bucket?: TelemetryBucket
}

export type TelemetryPayload = {
    event: typeof TELEMETRY_EVENT
    distinct_id: string
    properties: Record<string, unknown>
}

export type TelemetryStatusResponse = {
    revision: number
    decisionMade: boolean
    needsPrompt: boolean
    consentVersion: number
    version: number
    scopes: TelemetryScopes
    lastSentAt?: string
    hasWritePermission: boolean
    posthogDomain: string
    previewData: TelemetryPayload
}

export const defaultScopes = (): TelemetryScopes => ({
    nrchkb_version: false,
    runtime_env: false,
    usage_counts: false,
    used_plugins: false,
    daily_message_rate: false,
})

export const hasAnyEnabledScope = (scopes: TelemetryScopes): boolean =>
    scopes.nrchkb_version ||
    scopes.runtime_env ||
    scopes.usage_counts ||
    scopes.used_plugins ||
    scopes.daily_message_rate

export const normalizeScopes = (
    raw: unknown,
    fallback: TelemetryScopes = defaultScopes()
): TelemetryScopes => {
    const input =
        raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    return {
        nrchkb_version:
            typeof input.nrchkb_version === 'boolean'
                ? input.nrchkb_version
                : fallback.nrchkb_version,
        runtime_env:
            typeof input.runtime_env === 'boolean'
                ? input.runtime_env
                : fallback.runtime_env,
        usage_counts:
            typeof input.usage_counts === 'boolean'
                ? input.usage_counts
                : fallback.usage_counts,
        used_plugins:
            typeof input.used_plugins === 'boolean'
                ? input.used_plugins
                : fallback.used_plugins,
        daily_message_rate:
            typeof input.daily_message_rate === 'boolean'
                ? input.daily_message_rate
                : fallback.daily_message_rate,
    }
}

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

type TelemetryLogger = {
    debug: (msg: string) => void
    error: (msg: string) => void
}

export type TelemetrySender = (payload: TelemetryPayload) => Promise<void>

const defaultSendEvent: TelemetrySender = async (payload) => {
    const client = new PostHog(TELEMETRY_POSTHOG_API_KEY, {
        host: TELEMETRY_POSTHOG_HOST,
        flushAt: 1,
        flushInterval: 0,
        requestTimeout: SEND_TIMEOUT_MS,
        disableGeoip: true,
        fetchRetryCount: 0,
    })
    try {
        client.capture({
            distinctId: payload.distinct_id,
            event: payload.event,
            properties: payload.properties,
        })
    } finally {
        await client.shutdown()
    }
}

export type TelemetryServiceOptions = {
    RED: NodeAPI
    userDir: string
    nrchkbVersion: string
    sendEvent?: TelemetrySender
    nowFn?: () => number
    randomFn?: () => number
    log?: TelemetryLogger
}

export class TelemetryService {
    private readonly RED: NodeAPI
    private readonly statePath: string
    private readonly nrchkbVersion: string
    private readonly sendEvent: TelemetrySender
    private readonly nowFn: () => number
    private readonly randomFn: () => number
    private log: TelemetryLogger

    private state: TelemetryState
    private hapEvents = 0
    private flowMessages = 0
    private windowStartedAt: number
    private startupTimer?: NodeJS.Timeout
    private intervalTimer?: NodeJS.Timeout

    constructor(options: TelemetryServiceOptions) {
        this.RED = options.RED
        this.statePath = path.join(options.userDir, TELEMETRY_STATE_FILENAME)
        this.nrchkbVersion = options.nrchkbVersion
        this.sendEvent = options.sendEvent ?? defaultSendEvent
        this.nowFn = options.nowFn ?? Date.now
        this.randomFn = options.randomFn ?? Math.random
        this.log = options.log ?? scopedLoggerForLevel('NRCHKB', 'Telemetry')
        this.windowStartedAt = this.nowFn()
        this.state = this.loadState()
    }

    setLogLevel(level?: string) {
        this.log = scopedLoggerForLevel(
            'NRCHKB',
            'Telemetry',
            undefined,
            undefined,
            level
        )
    }

    private loadState(): TelemetryState {
        try {
            if (!fs.existsSync(this.statePath)) {
                return {
                    revision: 0,
                    decisionMade: false,
                    version: TELEMETRY_CONSENT_VERSION,
                    scopes: defaultScopes(),
                }
            }
            const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf8'))
            if (!raw || typeof raw !== 'object') {
                throw new Error('Telemetry state file is not an object')
            }
            const record = raw as Record<string, unknown>
            const scopes = normalizeScopes(record.scopes)
            const decisionMade = Boolean(record.decisionMade)
            const version =
                typeof record.version === 'number' &&
                Number.isInteger(record.version) &&
                record.version > 0
                    ? record.version
                    : 0
            const state: TelemetryState = {
                revision:
                    Number.isSafeInteger(record.revision) &&
                    (record.revision as number) >= 0
                        ? (record.revision as number)
                        : 0,
                decisionMade,
                version,
                scopes,
            }
            if (
                typeof record.distinct_id === 'string' &&
                record.distinct_id.length > 0 &&
                hasAnyEnabledScope(scopes)
            ) {
                state.distinct_id = record.distinct_id
            }
            if (
                typeof record.lastSentAt === 'string' &&
                !Number.isNaN(Date.parse(record.lastSentAt))
            ) {
                state.lastSentAt = record.lastSentAt
            }
            return state
        } catch (error) {
            this.log.debug(
                `Failed to load telemetry state from ${this.statePath}: ${error}`
            )
            return {
                revision: 0,
                decisionMade: false,
                version: TELEMETRY_CONSENT_VERSION,
                scopes: defaultScopes(),
            }
        }
    }

    private saveState() {
        try {
            const dir = path.dirname(this.statePath)
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true })
            }
            const tempPath = `${this.statePath}.tmp`
            fs.writeFileSync(
                tempPath,
                `${JSON.stringify(this.state, null, 2)}\n`,
                'utf8'
            )
            fs.renameSync(tempPath, this.statePath)
            return true
        } catch (error) {
            this.log.debug(
                `Failed to save telemetry state to ${this.statePath}: ${error}`
            )
            return false
        }
    }

    getState(): TelemetryState {
        return {
            ...this.state,
            scopes: { ...this.state.scopes },
        }
    }

    needsPrompt(): boolean {
        return (
            !this.state.decisionMade ||
            this.state.version < TELEMETRY_CONSENT_VERSION
        )
    }

    recordHapEvents(count = 1) {
        if (count > 0 && Number.isFinite(count)) {
            this.hapEvents += Math.floor(count)
        }
    }

    recordFlowMessage(count = 1) {
        if (count > 0 && Number.isFinite(count)) {
            this.flowMessages += Math.floor(count)
        }
    }

    resetCounters() {
        this.hapEvents = 0
        this.flowMessages = 0
        this.windowStartedAt = this.nowFn()
    }

    getCounters() {
        return {
            hapEvents: this.hapEvents,
            flowMessages: this.flowMessages,
            windowStartedAt: this.windowStartedAt,
        }
    }

    updateConsent(scopesInput: unknown): TelemetryState {
        const scopes = normalizeScopes(scopesInput, defaultScopes())
        const anyEnabled = hasAnyEnabledScope(scopes)
        const nextState: TelemetryState = {
            revision: this.state.revision + 1,
            decisionMade: true,
            version: TELEMETRY_CONSENT_VERSION,
            scopes,
        }
        if (this.state.lastSentAt) {
            nextState.lastSentAt = this.state.lastSentAt
        }
        if (anyEnabled) {
            nextState.distinct_id = this.state.distinct_id ?? uuidv4()
        }
        const previousState = this.state
        this.state = nextState
        if (!anyEnabled) {
            this.stopScheduler()
        }
        if (!this.saveState()) {
            if (anyEnabled) this.state = previousState
            throw new Error('Failed to save telemetry consent')
        }
        if (anyEnabled) this.startScheduler()
        return this.getState()
    }

    collectCandidateProperties(
        includeMessageBuckets = true
    ): TelemetryCandidateProperties {
        const nodes: Record<string, number> = {}
        const services: Record<string, number> = {}
        const characteristics: Record<string, number> = {}
        const usedPlugins: Record<string, number> = {}

        const pluginVersionById = new Map<string, string>()
        try {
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
            this.RED.nodes?.eachNode?.((node: any) => {
                const type = node?.type
                if (typeof type !== 'string') return
                if (NRCHKB_NODE_TYPES.has(type)) {
                    increment(nodes, type)
                }

                if (type === 'homekit-plugin-instance') {
                    recordPlugin(node.pluginId)
                }

                if (SERVICE_NODE_TYPES.has(type)) {
                    if (
                        typeof node.serviceName === 'string' &&
                        node.serviceName.trim()
                    ) {
                        increment(services, node.serviceName.trim())
                    }

                    const props = parseJsonObject(node.characteristicProperties)
                    if (props) {
                        for (const key of Object.keys(props)) {
                            increment(
                                characteristics,
                                classifyCharacteristicKey(key)
                            )
                        }
                    }

                    const inlinePlugins = parseJsonArray(node.plugins)
                    for (const entry of inlinePlugins) {
                        if (entry && typeof entry === 'object') {
                            recordPlugin((entry as Record<string, unknown>).id)
                        }
                    }
                }
            })
        } catch (error) {
            this.log.debug(`Failed to scan flows for telemetry: ${error}`)
        }

        const nodeMajor = process.versions.node.split('.')[0] ?? '0'
        let nodeRedVersion = 'unknown'
        try {
            const rawVersion = (
                this.RED as unknown as { version?: () => string }
            ).version?.()
            if (typeof rawVersion === 'string' && rawVersion.trim()) {
                nodeRedVersion = rawVersion.trim()
            }
        } catch {
            // Ignore missing version API.
        }

        const candidate: TelemetryCandidateProperties = {
            nrchkb_version: this.nrchkbVersion,
            env: {
                node: `${nodeMajor}.x`,
                node_red: nodeRedVersion,
                platform: `${os.platform()}/${os.arch()}`,
            },
            nodes,
            services,
            characteristics,
            used_plugins: usedPlugins,
        }

        if (includeMessageBuckets) {
            candidate.daily_hap_events_bucket = bucketMessageCount(
                this.hapEvents
            )
            candidate.daily_flow_messages_bucket = bucketMessageCount(
                this.flowMessages
            )
        }

        return candidate
    }

    buildPayload(
        scopes: TelemetryScopes,
        distinctId: string,
        candidate: TelemetryCandidateProperties,
        includeMessageBuckets = true
    ): TelemetryPayload | null {
        if (!hasAnyEnabledScope(scopes)) return null

        const properties: Record<string, unknown> = {
            $geoip_disable: true,
            $ip: null,
        }

        if (scopes.nrchkb_version) {
            properties.nrchkb_version = candidate.nrchkb_version
        }
        if (scopes.runtime_env) {
            properties.env = candidate.env
        }
        if (scopes.usage_counts) {
            properties.nodes = candidate.nodes
            properties.services = candidate.services
            properties.characteristics = candidate.characteristics
        }
        if (scopes.used_plugins) {
            properties.used_plugins = candidate.used_plugins
        }
        if (scopes.daily_message_rate && includeMessageBuckets) {
            if (candidate.daily_hap_events_bucket !== undefined) {
                properties.daily_hap_events_bucket =
                    candidate.daily_hap_events_bucket
            }
            if (candidate.daily_flow_messages_bucket !== undefined) {
                properties.daily_flow_messages_bucket =
                    candidate.daily_flow_messages_bucket
            }
        }

        return {
            event: TELEMETRY_EVENT,
            distinct_id: distinctId,
            properties,
        }
    }

    getStatus(hasWritePermission: boolean): TelemetryStatusResponse {
        const candidate = this.collectCandidateProperties(true)
        const previewData: TelemetryPayload = {
            event: TELEMETRY_EVENT,
            distinct_id: this.state.distinct_id ?? '<generated-on-opt-in>',
            properties: {
                $geoip_disable: true,
                $ip: null,
                ...candidate,
            },
        }
        return {
            revision: this.state.revision,
            decisionMade: this.state.decisionMade,
            needsPrompt: this.needsPrompt(),
            consentVersion: TELEMETRY_CONSENT_VERSION,
            version: this.state.version,
            scopes: { ...this.state.scopes },
            ...(this.state.lastSentAt
                ? { lastSentAt: this.state.lastSentAt }
                : {}),
            hasWritePermission,
            posthogDomain: TELEMETRY_POSTHOG_DOMAIN,
            previewData,
        }
    }

    async sendIfDue(): Promise<boolean> {
        if (!this.state.decisionMade) return false
        if (!hasAnyEnabledScope(this.state.scopes)) return false
        if (!this.state.distinct_id) return false

        const now = this.nowFn()
        if (this.state.lastSentAt) {
            const lastMs = Date.parse(this.state.lastSentAt)
            if (!Number.isNaN(lastMs) && now - lastMs < DAY_MS) {
                return false
            }
        }

        const isFullWindow = now - this.windowStartedAt >= DAY_MS
        const candidate = this.collectCandidateProperties(isFullWindow)
        const payload = this.buildPayload(
            this.state.scopes,
            this.state.distinct_id,
            candidate,
            isFullWindow
        )
        if (!payload) return false

        try {
            await this.sendEvent(payload)
            this.state.lastSentAt = new Date(now).toISOString()
            this.saveState()
            this.resetCounters()
            this.log.debug(
                `Telemetry submitted at ${new Date(this.nowFn()).toISOString()} (scheduled): ${JSON.stringify(payload)}`
            )
            return true
        } catch (error) {
            this.log.debug(`Telemetry send failed (ignored): ${error}`)
            return false
        }
    }

    startScheduler() {
        this.stopScheduler()
        if (!hasAnyEnabledScope(this.state.scopes)) return
        const jitter =
            STARTUP_JITTER_MIN_MS +
            Math.floor(
                this.randomFn() *
                    (STARTUP_JITTER_MAX_MS - STARTUP_JITTER_MIN_MS)
            )
        this.startupTimer = setTimeout(() => {
            this.startupTimer = undefined
            void this.sendIfDue()
        }, jitter)
        this.startupTimer.unref?.()

        this.intervalTimer = setInterval(() => {
            void this.sendIfDue()
        }, HOUR_MS)
        this.intervalTimer.unref?.()
    }

    stopScheduler() {
        if (this.startupTimer) {
            clearTimeout(this.startupTimer)
            this.startupTimer = undefined
        }
        if (this.intervalTimer) {
            clearInterval(this.intervalTimer)
            this.intervalTimer = undefined
        }
    }
}

let activeTelemetryService: TelemetryService | undefined

export const initTelemetryService = (
    options: TelemetryServiceOptions
): TelemetryService => {
    activeTelemetryService?.stopScheduler()
    activeTelemetryService = new TelemetryService(options)
    return activeTelemetryService
}

export const getTelemetryService = (): TelemetryService | undefined =>
    activeTelemetryService

export const stopTelemetryService = () => {
    activeTelemetryService?.stopScheduler()
    activeTelemetryService = undefined
}
