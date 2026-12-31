export const TELEMETRY_CONSENT_VERSION = 1
export const TELEMETRY_EVENT = 'nrchkb_daily_telemetry'
export const TELEMETRY_POSTHOG_DOMAIN = 'eu.i.posthog.com'
export const TELEMETRY_STATE_FILENAME = 'nrchkb-telemetry.json'

export const DAY_MS = 24 * 60 * 60 * 1000
export const HOUR_MS = 60 * 60 * 1000
export const SEND_TIMEOUT_MS = 5000
export const STARTUP_JITTER_MIN_MS = 5 * 60 * 1000
export const STARTUP_JITTER_MAX_MS = 60 * 60 * 1000
export type TelemetryBucket =
    '0' | '1-100' | '101-1k' | '1k-10k' | '10k-100k' | '100k+'

// A new scope always requires an explicit true value in the consent file.
export const scopeFields = {
    nrchkb_version: ['nrchkb_version'],
    runtime_env: ['env'],
    usage_counts: ['nodes', 'services', 'characteristics'],
    used_plugins: ['used_plugins'],
    daily_message_rate: [
        'daily_hap_events_bucket',
        'daily_flow_messages_bucket',
    ],
} as const satisfies Record<
    string,
    readonly (keyof TelemetryCandidateProperties)[]
>
export type TelemetryScopes = Record<keyof typeof scopeFields, boolean>
export const scopeKeys = Object.keys(scopeFields) as (keyof TelemetryScopes)[]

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
    env?: {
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
}

export type TelemetryLogger = {
    debug: (msg: string) => void
    error: (msg: string) => void
}

export type TelemetrySender = (payload: TelemetryPayload) => Promise<void>
