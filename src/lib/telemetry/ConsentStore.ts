import * as fs from 'node:fs'
import { writeJsonSync } from '../runtime/AtomicJson'
import {
    scopeKeys,
    TELEMETRY_CONSENT_VERSION,
    type TelemetryLogger,
    type TelemetryScopes,
    type TelemetryState,
} from './types'
export function normalizeScopes(raw: unknown): TelemetryScopes {
    const input =
        raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const scopes = {} as TelemetryScopes
    for (const key of scopeKeys)
        scopes[key] = Object.hasOwn(input, key) && input[key] === true
    return scopes
}
export const defaultScopes = () => normalizeScopes(undefined)
export const hasAnyEnabledScope = (scopes: TelemetryScopes) =>
    scopeKeys.some((key) => scopes[key])
function initialState(): TelemetryState {
    return {
        revision: 0,
        decisionMade: false,
        version: TELEMETRY_CONSENT_VERSION,
        scopes: defaultScopes(),
    }
}

export function loadState(
    statePath: string,
    log: TelemetryLogger
): TelemetryState {
    try {
        if (!fs.existsSync(statePath)) {
            return initialState()
        }
        const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'))
        if (!raw || typeof raw !== 'object') {
            throw new Error('Telemetry state file is not an object')
        }
        const record = raw as Record<string, unknown>
        const decisionMade = record.decisionMade === true
        const scopes = decisionMade
            ? normalizeScopes(record.scopes)
            : defaultScopes()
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
        log.debug(`Failed to load telemetry state from ${statePath}: ${error}`)
        return initialState()
    }
}

export function saveState(
    statePath: string,
    state: TelemetryState,
    log: TelemetryLogger
) {
    try {
        writeJsonSync(statePath, state)
        return true
    } catch (error) {
        log.debug(`Failed to save telemetry state to ${statePath}: ${error}`)
        return false
    }
}
