import type { Variable } from './template-json'

export type Translator = (key: string, fallback: string) => string

export type StartupPolicy = 'normal' | 'default' | 'restore' | 'wait'

export type EditorMode = 'basic' | 'advanced' | 'manual'

export type CharacteristicGroup = 'Required' | 'Optional' | 'Other' | 'Custom'

export type FieldKind = 'str' | 'num' | 'bool' | 'json' | 'multiple' | 'policy'

export type FieldOption = string | { value: string; label: string }

export interface CharacteristicProps {
    format?: string | Variable
    unit?: string | Variable
    description?: string | Variable
    minValue?: number | Variable
    maxValue?: number | Variable
    minStep?: number | Variable
    maxLen?: number | Variable
    maxDataLen?: number | Variable
    validValues?: number[] | Variable
    validValueRanges?: number[] | Variable
    perms?: string[] | Variable
    adminOnlyAccess?: number[] | Variable
    sensitive?: boolean | Variable
    transient?: boolean | Variable
    [key: string]: unknown
}

export interface CharacteristicState {
    startup?: StartupPolicy | string | Variable
    defaultValue?: unknown
    [key: string]: unknown
}

export interface CharacteristicRow extends CharacteristicProps {
    _nrchkb?: CharacteristicState
}

export type CharacteristicDocument = Record<string, CharacteristicRow>

export interface CharacteristicLabel {
    label: string
    value: string
}

export interface CatalogueEntry {
    key: string
    uuid: string
    group: CharacteristicGroup
    props: CharacteristicProps
    labels: CharacteristicLabel[]
    event: boolean
}

export interface CatalogueMeta {
    entries: CatalogueEntry[]
    formats: string[]
    units: string[]
    permissions: string[]
    access: CharacteristicLabel[]
}

export interface ValidationIssue {
    offset: number
    path: string
    reason: string
}

export interface InspectResult {
    doc?: CharacteristicDocument
    issues: ValidationIssue[]
    invalid: boolean
}

export interface EditorContext {
    doc: CharacteristicDocument
    meta: CatalogueMeta
    entries: Map<string, CatalogueEntry>
    panel: JQueryObject
    input: JQueryObject
    opened: Set<string>
    fallbacks: Set<string>
    getOptionalOpen: () => boolean | undefined
    setOptionalOpen: (open: boolean | undefined) => void
    t: Translator
    button: (
        parent: JQueryObject,
        label: string,
        onClick: () => void
    ) => JQueryObject
    warn: (parent: JQueryObject, message: string) => JQueryObject
    viewJSON: (parent: JQueryObject) => void
    show: (next?: EditorMode) => void
    save: (refresh: boolean) => void
    render: () => void
    restoreNote: () => void
}

export const defaultTranslator: Translator = (_key, fallback) => fallback

export const STARTUP_POLICIES: readonly StartupPolicy[] = [
    'normal',
    'default',
    'restore',
    'wait',
]

export const GROUPS: readonly CharacteristicGroup[] = [
    'Required',
    'Optional',
    'Other',
    'Custom',
]

export const ENV_MARKER = '__nrchkb_env__'
export const SIMPLE_VARIABLE = /^\$\{[^{}]+}$/
export const VAR_OPEN = '${'
