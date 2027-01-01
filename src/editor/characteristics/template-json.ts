import {
    type CharacteristicDocument,
    defaultTranslator,
    ENV_MARKER,
    type InspectResult,
    SIMPLE_VARIABLE,
    type Translator,
    VAR_OPEN,
    type ValidationIssue,
} from './types'

// Keep unquoted substitutions distinct from string interpolation. Never
// evaluate variables here or round large numbers through JSON.stringify.
export class Variable {
    readonly name: string

    constructor(name: string) {
        this.name = name
    }
}

const TOKEN_SOURCE =
    /"(?:\\.|[^"\\])*"|\$\{([^{}]+)}|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.source
const TOKEN_REGEX = new RegExp(TOKEN_SOURCE, 'g')
const WALK_REGEX = new RegExp(
    `${TOKEN_SOURCE}|[{}\\[\\],]|true|false|null`,
    'g'
)
const STRING_TOKEN_REGEX = /"(?:\\.|[^"\\])*"/g

interface StackFrame {
    path: Array<string | number>
    keys: Set<string>
    array: boolean
    index: number
}

export function isDynamic(value: unknown): boolean {
    return (
        value instanceof Variable ||
        (typeof value === 'string' && value.includes(VAR_OPEN))
    )
}

function getParseErrorOffset(error: unknown, masked: string): number {
    const message = error instanceof Error ? error.message : String(error)
    const position = message.match(/position (\d+)/)
    if (position) return Number(position[1])

    const lineMatch = message.match(/line (\d+) column (\d+)/)
    if (!lineMatch) return masked.length

    const lineNumber = Number(lineMatch[1])
    const columnNumber = Number(lineMatch[2])
    const precedingLength = masked
        .split('\n')
        .slice(0, lineNumber - 1)
        .join('\n').length
    const newlineOffset = lineNumber > 1 ? 1 : 0
    return precedingLength + newlineOffset + columnNumber - 1
}

function isUnsafeNumberToken(raw: string): boolean {
    if (!/^-?\d/.test(raw)) return false
    const numeric = Number(raw)
    return (
        !Number.isFinite(numeric) ||
        (Number.isInteger(numeric) && !Number.isSafeInteger(numeric)) ||
        Object.is(numeric, -0)
    )
}

export function inspect(
    source: string,
    t: Translator = defaultTranslator,
    visual = true
): InspectResult {
    const issues: ValidationIssue[] = []
    const report = (
        offset: number,
        path: Array<string | number>,
        reason: string
    ) => {
        issues.push({ offset, path: path.join('.'), reason })
    }

    // Mask bare ${...} references with spaces so JSON.parse error offsets stay aligned.
    const masked = source.replace(TOKEN_REGEX, (match, name?: string) =>
        name === undefined ? match : '0'.padEnd(match.length)
    )

    let doc: CharacteristicDocument
    try {
        doc = JSON.parse(masked || '{}') as CharacteristicDocument
    } catch (error) {
        const rawMessage =
            error instanceof Error ? error.message : String(error)
        report(
            getParseErrorOffset(error, masked),
            [],
            rawMessage.replace(/ at position \d+.*$/, '')
        )
        return { issues, invalid: true }
    }

    // JSON.parse has checked syntax. Walk source tokens to locate all
    // unsupported values, including duplicate keys lost during parsing.
    const stack: StackFrame[] = []
    let path: Array<string | number> = []

    for (const match of source.matchAll(WALK_REGEX)) {
        const [raw, varName] = match
        const offset = match.index ?? 0
        const frame = stack.at(-1)

        if (raw === ']' || raw === '}') {
            stack.pop()
            continue
        }
        if (raw === ',') {
            if (frame?.array) path = [...frame.path, ++frame.index]
            continue
        }

        const stringValue = raw.startsWith('"')
            ? (JSON.parse(raw) as string)
            : undefined

        if (
            frame &&
            stringValue !== undefined &&
            /^\s*:/.test(source.slice(offset + raw.length))
        ) {
            path = [...frame.path, stringValue]
            if (frame.keys.has(stringValue)) {
                report(
                    offset,
                    path,
                    t(
                        'duplicate',
                        'Duplicate key. Keep one entry for this property.'
                    )
                )
            }
            frame.keys.add(stringValue)
            if (stringValue.includes(ENV_MARKER) || isDynamic(stringValue)) {
                report(
                    offset,
                    path,
                    t(
                        'key',
                        'Use a fixed property name without reserved expressions.'
                    )
                )
            }
            continue
        }

        if (
            raw !== '{' &&
            (path.length < 2 || (path.length === 2 && path[1] === '_nrchkb'))
        ) {
            report(
                offset,
                path,
                t(
                    'object',
                    'Expected a JSON object. Use braces around the properties.'
                )
            )
        } else if (raw === '{' || raw === '[') {
            if (
                path.length === 3 &&
                path[1] === '_nrchkb' &&
                (path[2] === 'startup' || path[2] === 'defaultValue')
            ) {
                report(
                    offset,
                    path,
                    t('scalar', 'Use a single startup policy or value.')
                )
            }
        } else if (varName !== undefined || stringValue !== undefined) {
            if (raw.includes(ENV_MARKER) || stringValue?.includes(ENV_MARKER)) {
                report(
                    offset,
                    path,
                    t('reserved', 'Remove the reserved __nrchkb_env__ marker.')
                )
            }
            if (
                visual &&
                isDynamic(stringValue) &&
                !SIMPLE_VARIABLE.test(stringValue as string)
            ) {
                report(
                    offset,
                    path,
                    t(
                        'complex',
                        'Use a literal or a single environment reference instead of interpolation.'
                    )
                )
            }
        } else if (isUnsafeNumberToken(raw)) {
            report(
                offset,
                path,
                t(
                    'precision',
                    'This number cannot be edited safely. Keep it in Manual to preserve precision.'
                )
            )
        }

        if (raw === '{' || raw === '[') {
            stack.push({
                path,
                keys: new Set(),
                array: raw === '[',
                index: 0,
            })
            if (raw === '[') path = [...path, 0]
        }
    }

    if (!issues.length && masked !== source) {
        const replaced = source.replace(TOKEN_REGEX, (raw, name?: string) =>
            name === undefined ? raw : JSON.stringify(ENV_MARKER + name)
        )
        doc = JSON.parse(replaced, (_key, value: unknown) =>
            typeof value === 'string' && value.startsWith(ENV_MARKER)
                ? new Variable(value.slice(ENV_MARKER.length))
                : value
        ) as CharacteristicDocument
    }

    return { doc, issues, invalid: false }
}

export function parse(source: string): CharacteristicDocument {
    const { doc, issues } = inspect(source, undefined, false)
    const issue = issues[0]
    if (issue) throw new Error(issue.reason)
    return doc ?? {}
}

export function serialize(value: unknown): string {
    return JSON.stringify(
        value,
        (_key, item: unknown) =>
            item instanceof Variable ? ENV_MARKER + item.name : item,
        2
    ).replace(STRING_TOKEN_REGEX, (match) => {
        if (!match.startsWith(`"${ENV_MARKER}`)) return match
        const inner = (JSON.parse(match) as string).slice(ENV_MARKER.length)
        return `${VAR_OPEN}${inner}}`
    })
}

export function validJSON(source: string): boolean {
    try {
        const masked = (source || '{}').replace(TOKEN_REGEX, (match, name) =>
            name === undefined ? match : '0'
        )
        JSON.parse(masked)
        return true
    } catch {
        return false
    }
}
