import { createField } from './field'
import { describeValue, numericFormat } from './model'

import {
    type CatalogueEntry,
    type CharacteristicProps,
    type CharacteristicRow,
    type EditorContext,
    type FieldKind,
    type FieldOption,
} from './types'

const REFRESH_PROPS = new Set([
    'format',
    'transient',
    'validValues',
    'minValue',
    'maxValue',
    'unit',
])

type PropertySpec = [FieldKind, FieldOption[]?]

function buildPropertySpecs(
    ctx: EditorContext,
    row: CharacteristicRow,
    props: CharacteristicProps,
    permissionLabels: Record<string, string>
): Record<string, PropertySpec> {
    const specs: Record<string, PropertySpec> = {}
    if (props.format === 'string') {
        specs.maxLen = ['num']
    } else if (props.format === 'data') {
        specs.maxDataLen = ['num']
    } else if (numericFormat(props.format)) {
        Object.assign(specs, {
            minValue: ['num'],
            maxValue: ['num'],
            minStep: ['num'],
            validValues: ['json'],
            validValueRanges: ['json'],
        })
    }

    specs.format = ['str', ctx.meta.formats]
    if (numericFormat(props.format) || Object.hasOwn(row, 'unit')) {
        specs.unit = ['str', ctx.meta.units]
    }
    specs.description = ['str']
    specs.perms = [
        'multiple',
        ctx.meta.permissions.map((value) => ({
            value,
            label: permissionLabels[value],
        })),
    ]
    specs.adminOnlyAccess = ['multiple', ctx.meta.access]
    specs.sensitive = ['bool']
    specs.transient = ['bool']
    return specs
}

export function buildPropertyEditors(
    ctx: EditorContext,
    details: JQueryObject,
    row: CharacteristicRow,
    entry: CatalogueEntry,
    props: CharacteristicProps,
    update: (
        target: Record<string, unknown>,
        prop: string,
        value: unknown,
        refresh: boolean
    ) => void
): void {
    const { meta, t, button } = ctx
    const permissionLabels = Object.fromEntries(
        meta.permissions.map((code) => [code, t(code, code)])
    )
    const specs = buildPropertySpecs(ctx, row, props, permissionLabels)
    const ordered = Object.entries(specs).sort(
        ([a], [b]) =>
            Number(Object.hasOwn(row, b)) - Number(Object.hasOwn(row, a))
    )

    for (const [prop, [kind, options]] of ordered) {
        const inherited =
            prop === 'perms'
                ? Array.isArray(entry.props.perms)
                    ? entry.props.perms
                          .map((code) => permissionLabels[code])
                          .join(', ')
                    : undefined
                : describeValue(entry.props[prop])
        const inheritedLabel = t('inherited', 'Inherited')
        const label = t(prop === 'sensitive' ? 'sensitiveFlag' : prop, prop)
        const slot = $('<div class="nv-slot">').appendTo(details)
        $('<span class="nv-label">')
            .text(label)
            .attr('title', prop)
            .appendTo(slot)
        const control = $('<div class="nv-control">').appendTo(slot)
        const hint =
            inherited === undefined
                ? inheritedLabel
                : `${inheritedLabel} · ${inherited}`

        const editProperty = () => {
            control.empty()
            const seed = row[prop] ?? entry.props[prop]
            const editor = createField(
                control,
                prop,
                seed,
                kind,
                options,
                (value) => update(row, prop, value, REFRESH_PROPS.has(prop)),
                inheritedLabel,
                true
            )
            editor
                .find('.red-ui-typedInput-type-select,.red-ui-typedInput-input')
                .attr('aria-label', label)
            button(control, t('reset', 'Reset'), () => {
                if (Object.hasOwn(row, prop)) update(row, prop, undefined, true)
                else renderInherited()
            })
                .addClass('nv-link')
                .attr('aria-label', `${t('reset', 'Reset')} ${label}`)
            return editor
        }

        const renderInherited = () => {
            control.empty()
            button(control, hint, () => {
                const editor = editProperty()
                const seed = entry.props[prop]
                if (seed !== undefined) {
                    update(row, prop, seed, false)
                } else if (
                    kind === 'bool' ||
                    (options && kind !== 'multiple' && kind !== 'json')
                ) {
                    editor.children('input').trigger('change')
                }
                editor
                    .find(
                        '.red-ui-typedInput-input:visible,.red-ui-typedInput-type-select'
                    )
                    .last()
                    .trigger('focus')
            })
                .addClass('nv-inherit')
                .attr({ title: hint, 'aria-label': `${label} · ${hint}` })
        }

        if (row[prop] === undefined) renderInherited()
        else editProperty()
    }
}
