import { describe, expect, it } from 'vitest'
import type { TelemetryScopes } from '../../lib/telemetry/types'
import { scopeKeys } from '../../lib/telemetry/types'
import { SCOPE_ITEMS, telemetryActionState } from './telemetry-state'

const off: TelemetryScopes = {
    nrchkb_version: false,
    runtime_env: false,
    usage_counts: false,
    used_plugins: false,
    daily_message_rate: false,
}
const on = { ...off, nrchkb_version: true }
const status = (
    scopes: TelemetryScopes,
    decisionMade = true,
    hasWritePermission = true
) => ({ scopes, decisionMade, hasWritePermission, needsPrompt: !decisionMade })

describe('telemetry action state', () => {
    it('requires a selection for the first approval', () => {
        expect(telemetryActionState(status(off, false), off).disabled).toBe(
            true
        )
        expect(telemetryActionState(status(off, false), on).disabled).toBe(
            false
        )
    })

    it('allows changes in either direction and disables the saved selection', () => {
        expect(telemetryActionState(status(on), off)).toEqual({
            decided: true,
            hasChecked: false,
            disabled: false,
        })
        expect(telemetryActionState(status(off), on)).toEqual({
            decided: true,
            hasChecked: true,
            disabled: false,
        })
        expect(telemetryActionState(status(off), off).disabled).toBe(true)
        expect(telemetryActionState(status(on), on).disabled).toBe(true)
    })

    it.each([on, off])(
        'allows unchanged preferences only when renewal is due',
        (scopes) => {
            const renewal = { ...status(scopes), needsPrompt: true }
            expect(telemetryActionState(renewal, scopes).disabled).toBe(false)
            expect(
                telemetryActionState(
                    { ...renewal, hasWritePermission: false },
                    scopes
                ).disabled
            ).toBe(true)
        }
    )
    it('does not enable saving without write permission', () => {
        expect(
            telemetryActionState(status(on, true, false), off).disabled
        ).toBe(true)
    })
})

it('offers every consent category exactly once and defaults new categories to off', () => {
    expect(SCOPE_ITEMS.map((item) => item.key).sort()).toEqual(
        [...scopeKeys].sort()
    )
    expect(scopeKeys.every((key) => off[key] === false)).toBe(true)
})
