import { isDynamic, serialize, Variable } from './template-json'
import { ENV_MARKER, type FieldKind, type FieldOption, VAR_OPEN } from './types'

function resolveFieldType(
    current: unknown,
    kind: FieldKind,
    options: FieldOption[] | undefined,
    override: boolean
): string {
    if (kind === 'policy' && !isDynamic(current)) {
        return typeof current === 'string' ? current : 'normal'
    }
    if (current === undefined && !override) return 'none'
    if (isDynamic(current)) return 'env'
    if (options) return 'choice'
    return kind
}

function formatFieldValue(current: unknown, kind: FieldKind): string {
    if (current instanceof Variable) return current.name
    if (kind === 'json') return JSON.stringify(current) ?? ''
    if (Array.isArray(current)) return current.join(',')
    return current === undefined ? '' : String(current)
}

function parseEnvValue(
    raw: string,
    kind: FieldKind,
    current: unknown
): string | Variable {
    if (
        !raw.trim() ||
        raw.includes(ENV_MARKER) ||
        /[{}]/.test(raw.replace(/\$\{[^{}]+}/g, ''))
    ) {
        throw new Error('Invalid environment reference')
    }

    const expression = raw.match(/^\$\{([^{}]+)}$/)
    if (
        expression &&
        kind !== 'str' &&
        kind !== 'policy' &&
        typeof current !== 'string'
    ) {
        return new Variable(expression[1])
    }
    if (raw.includes(VAR_OPEN)) return raw
    if (/[{}"\r\n]/.test(raw)) throw new Error('Invalid environment reference')
    if (
        (kind === 'str' || kind === 'policy') &&
        !(current instanceof Variable)
    ) {
        return `${VAR_OPEN}${raw}}`
    }
    return new Variable(raw)
}

function parseFieldValue(
    selected: string,
    raw: string,
    kind: FieldKind,
    label: string,
    current: unknown
): unknown {
    if (selected === 'env') return parseEnvValue(raw, kind, current)
    if (kind === 'policy') return selected === 'normal' ? undefined : selected
    if (selected === 'none') return undefined

    let parsed: unknown
    if (kind === 'num') {
        const numeric = Number(raw)
        if (
            !String(raw).trim() ||
            !Number.isFinite(numeric) ||
            (Number.isInteger(numeric) && !Number.isSafeInteger(numeric))
        ) {
            throw new Error('Invalid number')
        }
        parsed = numeric
    } else if (kind === 'bool') {
        parsed = raw === 'true'
    } else if (kind === 'json') {
        const arr = JSON.parse(raw) as unknown
        if (
            !Array.isArray(arr) ||
            !arr.every(
                (item) =>
                    typeof item === 'number' &&
                    Number.isFinite(item) &&
                    (!Number.isInteger(item) || Number.isSafeInteger(item))
            )
        ) {
            throw new Error('Invalid JSON number array')
        }
        parsed = arr
    } else if (kind === 'multiple') {
        parsed = raw
            ? raw
                  .split(',')
                  .map((item) =>
                      label === 'adminOnlyAccess' ? Number(item) : item
                  )
            : []
    } else {
        parsed = raw
    }

    if (typeof parsed === 'string' && parsed.includes(ENV_MARKER)) {
        throw new Error('Reserved marker')
    }
    return parsed
}

export function createField(
    parent: JQueryObject,
    label: string,
    initial: unknown,
    kind: FieldKind,
    options: FieldOption[] | undefined,
    onChange: (value: unknown) => void,
    emptyLabel = 'Inherited',
    override = false
): JQueryObject {
    let current = initial
    const box = $('<div class="nv-field">').appendTo(parent)
    $('<small>').text(label).appendTo(box)

    const blank: TypedInputTypeDefinition = {
        value: 'none',
        label: emptyLabel,
        hasValue: false,
    }
    const literal: string | TypedInputTypeDefinition = options
        ? {
              value: 'choice',
              label,
              icon: 'fa fa-list',
              options,
              multiple: kind === 'multiple',
          }
        : kind
    const defaultType = resolveFieldType(current, kind, options, override)
    const types: Array<string | TypedInputTypeDefinition> =
        kind === 'policy'
            ? [
                  ...(options ?? []).map((option) => ({
                      ...(typeof option === 'string'
                          ? { value: option, label: option }
                          : option),
                      hasValue: false,
                  })),
                  'env',
              ]
            : override
              ? [literal, 'env']
              : [blank, literal, 'env']

    const control = $('<input type="text">')
        .attr('aria-label', label)
        .val(formatFieldValue(current, kind))
        .appendTo(box)

    control.typedInput({ types, default: defaultType })
    control.typedInput('width', '100%')
    box.find('.red-ui-typedInput-input').attr('aria-label', label)
    box.find('.red-ui-typedInput-type-select').attr({
        'aria-label': label,
        title: label,
    })
    box.toggleClass('nv-explicit', defaultType !== 'none')
    if (defaultType === 'none' || kind === 'policy' || current === undefined) {
        box.find('.input-error').removeClass('input-error')
    }

    control.on('change', () => {
        const selected = control.typedInput('type')
        if (kind === 'policy') {
            parent.toggleClass('nv-env', selected === 'env')
        }
        const raw = control.typedInput('value')
        if (
            !raw &&
            selected !== 'str' &&
            selected !== 'none' &&
            kind !== 'policy' &&
            current === undefined
        ) {
            box.removeClass('nv-invalid')
                .find('.input-error')
                .removeClass('input-error')
            return
        }

        let next: unknown
        try {
            next = parseFieldValue(selected, raw, kind, label, current)
        } catch {
            box.addClass('nv-invalid')
            return
        }

        box.removeClass('nv-invalid').toggleClass(
            'nv-explicit',
            selected !== 'none'
        )
        if (
            (next === undefined) !== (current === undefined) ||
            serialize([next]) !== serialize([current])
        ) {
            current = next
            onChange(next)
        }
    })

    return box
}
