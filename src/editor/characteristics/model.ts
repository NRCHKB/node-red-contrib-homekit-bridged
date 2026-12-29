import { isDynamic, Variable } from './template-json'
import {
    type CatalogueEntry,
    type CharacteristicDocument,
    type CharacteristicProps,
    type CharacteristicRow,
    type CharacteristicState,
    defaultTranslator,
    type EditorMode,
    STARTUP_POLICIES,
    type StartupPolicy,
    type Translator,
    VAR_OPEN,
} from './types'

const NUMERIC_FORMATS = new Set([
    'int',
    'float',
    'uint8',
    'uint16',
    'uint32',
    'uint64',
])

const BINARY_FORMATS = new Set(['data', 'tlv8'])

export function isBinaryFormat(format: unknown): boolean {
    return typeof format === 'string' && BINARY_FORMATS.has(format)
}

export function numericFormat(format: unknown): boolean {
    return typeof format === 'string' && NUMERIC_FORMATS.has(format)
}

export function isStartupPolicy(value: unknown): value is StartupPolicy {
    return (
        typeof value === 'string' &&
        (STARTUP_POLICIES as readonly string[]).includes(value)
    )
}

export function describeValue(value: unknown): string | undefined {
    if (value instanceof Variable) return `${VAR_OPEN}${value.name}}`
    if (Array.isArray(value)) return value.join(', ')
    if (value === undefined) return undefined
    return String(value)
}

export function hiddenSettings(
    row: CharacteristicRow,
    entry: CatalogueEntry | undefined
): string[] {
    const state = row._nrchkb ?? {}
    const hidden = Object.keys(row).filter((key) => key !== '_nrchkb')
    for (const [key, value] of Object.entries(state)) {
        if (key === 'startup' && isStartupPolicy(value)) continue
        if (
            key === 'defaultValue' &&
            state.startup === 'default' &&
            !isDynamic(value) &&
            !isBinaryFormat(row.format ?? entry?.props.format)
        ) {
            continue
        }
        hidden.push(key)
    }
    return hidden
}

// Required characteristics exist in Advanced even when the flow has no overrides.
export function advancedRows(
    doc: CharacteristicDocument,
    entries: Iterable<CatalogueEntry>
): Map<string, CharacteristicRow> {
    const rows = new Map<string, CharacteristicRow>()
    for (const entry of entries) {
        if (entry.group === 'Required') rows.set(entry.key, {})
    }
    for (const [key, row] of Object.entries(doc)) {
        rows.set(key, row)
    }
    return rows
}

export function storeRow(
    doc: CharacteristicDocument,
    key: string,
    row: CharacteristicRow,
    required: boolean
): void {
    if (required && !Object.keys(row).length) delete doc[key]
    else doc[key] = row
}

export function openingMode(
    doc: CharacteristicDocument,
    entries: Map<string, CatalogueEntry>
): EditorMode {
    for (const [key, row] of Object.entries(doc)) {
        const entry = entries.get(key)
        if (
            !entry ||
            (entry.group !== 'Required' && entry.group !== 'Optional') ||
            hiddenSettings(row, entry).length
        ) {
            return 'advanced'
        }
    }
    return 'basic'
}

export function friendly(key: string): string {
    return key
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
        .replace('Heating Cooling', 'Heating/Cooling')
}

export function nonDefault(row: CharacteristicRow): boolean {
    return (
        Object.keys(row).some((key) => key !== '_nrchkb') ||
        (row._nrchkb?.startup ?? 'normal') !== 'normal' ||
        row._nrchkb?.defaultValue !== undefined
    )
}

export function problem(
    props: CharacteristicProps,
    state: CharacteristicState,
    t: Translator = defaultTranslator
): string {
    if (
        !isDynamic(props.minValue) &&
        !isDynamic(props.maxValue) &&
        Number(props.minValue) > Number(props.maxValue)
    ) {
        return 'Minimum exceeds maximum.'
    }
    if (
        props.minStep !== undefined &&
        !isDynamic(props.minStep) &&
        !(Number(props.minStep) > 0)
    ) {
        return 'Step must be positive.'
    }

    for (const key of ['maxLen', 'maxDataLen'] as const) {
        const val = props[key]
        if (
            val !== undefined &&
            !isDynamic(val) &&
            (!Number.isSafeInteger(val) ||
                Number(val) < 0 ||
                (key === 'maxLen' && Number(val) > 256))
        ) {
            return `Invalid ${key}`
        }
    }

    for (const key of ['validValues', 'validValueRanges'] as const) {
        const val = props[key]
        if (
            val !== undefined &&
            !isDynamic(val) &&
            (!Array.isArray(val) ||
                !val.every(Number.isFinite) ||
                (key === 'validValueRanges' &&
                    (val.length !== 2 || val[0] > val[1])))
        ) {
            return `Invalid ${key}`
        }
    }

    const defaultValue = state.defaultValue
    if (defaultValue === undefined) {
        return state.startup === 'default'
            ? t('missing', 'A default value is required.')
            : ''
    }
    if (isDynamic(defaultValue) || isDynamic(props.format)) return ''

    const error = t(
        'invalid',
        'Default does not match the effective properties.'
    )
    if (props.format === 'bool') {
        return typeof defaultValue === 'boolean' ? '' : error
    }
    if (props.format === 'string') {
        const maxLen = typeof props.maxLen === 'number' ? props.maxLen : 64
        return typeof defaultValue === 'string' && defaultValue.length <= maxLen
            ? ''
            : error
    }
    if (isBinaryFormat(props.format)) return ''

    if (
        typeof defaultValue !== 'number' ||
        !Number.isFinite(defaultValue) ||
        (props.format !== 'float' && !Number.isSafeInteger(defaultValue))
    ) {
        return error
    }
    if (
        typeof props.format === 'string' &&
        props.format.startsWith('uint') &&
        (defaultValue < 0 || defaultValue >= 2 ** Number(props.format.slice(4)))
    ) {
        return error
    }
    if (
        props.format === 'int' &&
        (defaultValue < -2147483648 || defaultValue > 2147483647)
    ) {
        return error
    }
    if (
        (props.minValue !== undefined &&
            defaultValue < Number(props.minValue)) ||
        (props.maxValue !== undefined &&
            defaultValue > Number(props.maxValue)) ||
        (Array.isArray(props.validValues) &&
            !props.validValues.includes(defaultValue)) ||
        (Array.isArray(props.validValueRanges) &&
            (defaultValue < props.validValueRanges[0] ||
                defaultValue > props.validValueRanges[1]))
    ) {
        return error
    }
    if (typeof props.minStep === 'number' && !isDynamic(props.minValue)) {
        const min = typeof props.minValue === 'number' ? props.minValue : 0
        const steps = (defaultValue - min) / props.minStep
        if (Math.abs(steps - Math.round(steps)) > 1e-7) return error
    }
    return ''
}
