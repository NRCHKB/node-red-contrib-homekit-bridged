import {
    scopeKeys,
    type TelemetryScopes,
    type TelemetryStatusResponse,
} from '../../lib/telemetry/types'

type ConsentFields = Pick<
    TelemetryStatusResponse,
    'decisionMade' | 'needsPrompt' | 'hasWritePermission' | 'scopes'
>
export type ConsentStatus = ConsentFields &
    Pick<TelemetryStatusResponse, 'revision'>

export function isConsentStatus(value: unknown): value is ConsentStatus {
    if (!value || typeof value !== 'object') return false
    const data = value as Record<string, unknown>
    if (
        typeof data.revision !== 'number' ||
        !Number.isSafeInteger(data.revision) ||
        data.revision < 0 ||
        typeof data.decisionMade !== 'boolean' ||
        typeof data.needsPrompt !== 'boolean' ||
        typeof data.hasWritePermission !== 'boolean'
    )
        return false
    const scopes = data.scopes
    if (!scopes || typeof scopes !== 'object' || Array.isArray(scopes))
        return false
    return scopeKeys.every(
        (key) =>
            Object.hasOwn(scopes, key) &&
            typeof Reflect.get(scopes, key) === 'boolean'
    )
}
export function telemetryActionState(
    status: ConsentFields | undefined,
    selected: TelemetryScopes
) {
    const hasChecked = Object.values(selected).some(Boolean)
    const decided = Boolean(status?.decisionMade)
    const isDirty = scopeKeys.some(
        (key) => selected[key] !== Boolean(status?.scopes?.[key])
    )
    return {
        decided,
        hasChecked,
        disabled:
            !status?.hasWritePermission ||
            (decided ? !isDirty && !status.needsPrompt : !hasChecked),
    }
}

export const SCOPE_ITEMS = [
    {
        key: 'nrchkb_version',
        title: 'NRCHKB version',
        desc: 'e.g., 2.2.0',
        tooltip:
            'Just the version number you are running (like 2.2.0), so we know which releases people are on.',
    },
    {
        key: 'runtime_env',
        title: 'Runtime environment',
        desc: 'Node.js, Node-RED & OS (linux/arm64)',
        tooltip:
            'Your Node.js version, Node-RED version, and OS type (like linux/arm64), so we know which platforms to keep supporting.',
    },
    {
        key: 'usage_counts',
        title: 'Nodes, services, characteristics & counts',
        desc: 'e.g., Lightbulb: 8 (custom as Custom)',
        tooltip:
            'Which smart-home types you use and how many of each. Custom characteristic names are never sent (counted only as Custom). We never see device names, rooms, or home layout.',
    },
    {
        key: 'used_plugins',
        title: 'Used NRCHKB plugins',
        desc: 'Full plugin ID & version only',
        tooltip:
            'Only the full plugin ID and version for embedded and external plugins actively used in your flows (like nrchkb-plugin-example@1.0.0). No settings, passwords, or keys.',
    },
    {
        key: 'daily_message_rate',
        title: 'Daily message rate',
        desc: 'Bucketed ranges (e.g., 1k-10k)',
        tooltip:
            'Counts HomeKit reads and writes and incoming flow messages in broad ranges. Message contents are excluded.',
    },
] as const satisfies readonly {
    key: keyof TelemetryScopes
    title: string
    desc: string
    tooltip: string
}[]
