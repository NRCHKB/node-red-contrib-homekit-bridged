import { randomUUID } from 'node:crypto'
import * as path from 'node:path'
import type { NodeAPI } from 'node-red'
import { scopedLoggerForLevel } from '../utils/LogUtils'
import {
    hasAnyEnabledScope,
    loadState,
    normalizeScopes,
    saveState,
} from './ConsentStore'
import { MessageCounters, setActiveCounters } from './MessageCounters'
import { buildPayload } from './Payload'
import { defaultSendEvent } from './PostHogSender'
import { Scheduler } from './Scheduler'
import {
    DAY_MS,
    TELEMETRY_CONSENT_VERSION,
    TELEMETRY_POSTHOG_DOMAIN,
    TELEMETRY_STATE_FILENAME,
    type TelemetryLogger,
    type TelemetryScopes,
    type TelemetrySender,
    type TelemetryState,
    type TelemetryStatusResponse,
} from './types'
import { collectUsage } from './UsageCollector'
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
    private readonly scheduler: Scheduler
    private log: TelemetryLogger

    private state: TelemetryState
    readonly counters: MessageCounters
    private sending = false

    constructor(options: TelemetryServiceOptions) {
        this.RED = options.RED
        this.statePath = path.join(options.userDir, TELEMETRY_STATE_FILENAME)
        this.nrchkbVersion = options.nrchkbVersion
        this.sendEvent = options.sendEvent ?? defaultSendEvent
        this.nowFn = options.nowFn ?? Date.now
        this.scheduler = new Scheduler(options.randomFn ?? Math.random, () =>
            this.sendIfDue()
        )
        this.log = options.log ?? scopedLoggerForLevel('NRCHKB', 'Telemetry')
        this.counters = new MessageCounters(this.nowFn)
        this.state = loadState(this.statePath, this.log)
        this.syncCounters()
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

    private syncCounters() {
        const enabled =
            this.state.decisionMade && this.state.scopes.daily_message_rate
        if (enabled === this.counters.enabled) return
        this.counters.configure(enabled)
        if (activeTelemetryService === this) setActiveCounters(this.counters)
    }
    recordHapEvents(count = 1) {
        this.counters.recordHapEvents(count)
    }
    recordFlowMessage(count = 1) {
        this.counters.recordFlowMessage(count)
    }
    getCounters() {
        return this.counters.snapshot()
    }

    updateConsent(scopesInput: unknown): TelemetryState {
        const scopes = normalizeScopes(scopesInput)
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
            nextState.distinct_id = this.state.distinct_id ?? randomUUID()
        }
        const previousState = this.state
        this.state = nextState
        if (!anyEnabled) {
            this.stopScheduler()
        }
        if (!saveState(this.statePath, this.state, this.log)) {
            if (anyEnabled) this.state = previousState
            this.syncCounters()
            throw new Error('Failed to save telemetry consent')
        }
        this.syncCounters()
        if (anyEnabled) this.startScheduler()
        return this.getState()
    }

    preview(scopes: TelemetryScopes) {
        const window = this.getCounters()
        const full =
            scopes.daily_message_rate &&
            this.counters.enabled &&
            this.nowFn() - window.windowStartedAt >= DAY_MS
        if (!hasAnyEnabledScope(scopes)) return null
        const candidate = collectUsage(
            this.RED,
            this.nrchkbVersion,
            this.log,
            scopes,
            full ? window : undefined
        )
        return buildPayload(
            scopes,
            this.state.distinct_id ?? '<generated-on-opt-in>',
            candidate
        )
    }
    getStatus(hasWritePermission: boolean): TelemetryStatusResponse {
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
        }
    }

    async sendIfDue(): Promise<boolean> {
        if (this.sending || !this.state.decisionMade) return false
        if (!hasAnyEnabledScope(this.state.scopes)) return false
        if (!this.state.distinct_id) return false

        const now = this.nowFn()
        if (this.state.lastSentAt) {
            const lastMs = Date.parse(this.state.lastSentAt)
            if (!Number.isNaN(lastMs) && now - lastMs < DAY_MS) {
                return false
            }
        }
        const payload = this.preview(this.state.scopes)
        if (!payload) return false

        this.sending = true
        const consent = this.state

        try {
            await this.sendEvent(payload)
            if (consent !== this.state) return true
            this.state.lastSentAt = new Date(now).toISOString()
            saveState(this.statePath, this.state, this.log)
            this.counters.reset()
            this.log.debug(
                `Telemetry submitted at ${new Date(this.nowFn()).toISOString()} (scheduled): ${JSON.stringify(payload)}`
            )
            return true
        } catch (error) {
            this.log.debug(`Telemetry send failed (ignored): ${error}`)
            return false
        } finally {
            this.sending = false
        }
    }

    startScheduler() {
        if (this.state.decisionMade && hasAnyEnabledScope(this.state.scopes))
            this.scheduler.start()
    }
    stopScheduler() {
        this.scheduler.stop()
    }
}
let activeTelemetryService: TelemetryService | undefined

export const initTelemetryService = (
    options: TelemetryServiceOptions
): TelemetryService => {
    activeTelemetryService?.stopScheduler()
    activeTelemetryService = new TelemetryService(options)
    setActiveCounters(activeTelemetryService.counters)
    return activeTelemetryService
}

export const getTelemetryService = (): TelemetryService | undefined =>
    activeTelemetryService

export const stopTelemetryService = () => {
    activeTelemetryService?.stopScheduler()
    activeTelemetryService = undefined
    setActiveCounters()
}
