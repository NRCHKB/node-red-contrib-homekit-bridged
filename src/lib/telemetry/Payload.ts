import {
    scopeFields,
    scopeKeys,
    TELEMETRY_EVENT,
    type TelemetryCandidateProperties,
    type TelemetryPayload,
    type TelemetryScopes,
} from './types'

export function buildPayload(
    scopes: TelemetryScopes,
    distinctId: string,
    candidate: TelemetryCandidateProperties
): TelemetryPayload | null {
    const properties: Record<string, unknown> = {}
    for (const scope of scopeKeys) {
        if (!scopes[scope]) continue
        for (const key of scopeFields[scope]) {
            if (candidate[key] !== undefined) properties[key] = candidate[key]
        }
    }
    if (!Object.keys(properties).length) return null
    return {
        event: TELEMETRY_EVENT,
        distinct_id: distinctId,
        properties: { $geoip_disable: true, $ip: null, ...properties },
    }
}
