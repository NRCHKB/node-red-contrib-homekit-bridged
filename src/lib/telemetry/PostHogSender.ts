import {
    SEND_TIMEOUT_MS,
    TELEMETRY_POSTHOG_DOMAIN,
    type TelemetrySender,
} from './types'
export const TELEMETRY_POSTHOG_HOST = `https://${TELEMETRY_POSTHOG_DOMAIN}`
// Write-only PostHog Cloud EU project token (server-side only; never sent to browser).
const TELEMETRY_POSTHOG_API_KEY =
    'phc_nf6FuRpRCiBSkKjnCTaociJy8mkGWYjinCYGfdwXpcXy'
export const defaultSendEvent: TelemetrySender = async (payload) => {
    const { PostHog } = await import('posthog-node')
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
