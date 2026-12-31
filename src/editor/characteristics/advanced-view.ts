import { createField } from './field'
import {
    advancedRows,
    describeValue,
    isBinaryFormat,
    isStartupPolicy,
    nonDefault,
    numericFormat,
    problem,
    storeRow,
} from './model'
import { renderPicker } from './picker'
import { buildPropertyEditors } from './property-editors'
import { isDynamic } from './template-json'
import {
    type CharacteristicProps,
    type CharacteristicRow,
    type CharacteristicState,
    type EditorContext,
    type FieldKind,
    SIMPLE_VARIABLE,
    STARTUP_POLICIES,
} from './types'

const SENSITIVE_KEY_PATTERN =
    /Motion|Occupancy|Identify|HoldPosition|Camera|Pairing|ControlPoint/

function renderAdvancedRow(
    ctx: EditorContext,
    key: string,
    row: CharacteristicRow
): void {
    const {
        doc,
        entries,
        panel,
        opened,
        fallbacks,
        t,
        button,
        warn,
        viewJSON,
        save,
        render,
    } = ctx
    const entry = entries.get(key)
    const block = $('<div class="nv-block">').appendTo(panel)
    const heading = $('<div class="nv-heading">').appendTo(block)

    const toggleDetails = () => {
        if (opened.has(key)) opened.delete(key)
        else opened.add(key)
        details.toggle(opened.has(key))
        updateHeader()
    }
    const header = button(heading, key, toggleDetails).addClass('nv-title')

    if (!entry) {
        header.prop('disabled', true)
        warn(block, t('unknown', 'Unregistered characteristic. Use Manual.'))
        viewJSON(block)
        return
    }

    const state: CharacteristicState = row._nrchkb ?? {}
    if (
        state.startup !== undefined &&
        !isDynamic(state.startup) &&
        !isStartupPolicy(state.startup)
    ) {
        header.prop('disabled', true)
        warn(block, 'Unknown startup policy. Use Manual.')
        viewJSON(block)
        return
    }

    const props: CharacteristicProps = { ...entry.props, ...row }
    const group = t(entry.group.toLowerCase(), entry.group)
    const unsupported = entry.group === 'Other' || entry.group === 'Custom'
    const role = $('<span class="nv-group">').appendTo(heading)
    const line = $('<div class="nv-start">')
        .toggleClass('nv-default', state.startup === 'default')
        .toggleClass('nv-env', isDynamic(state.startup))
        .appendTo(heading)
    const count = $('<span class="nv-count">').appendTo(heading)
    if (unsupported) {
        $('<span class="nv-badge">')
            .text(`⚠ ${t('unsupportedShort', 'Unsupported')}`)
            .attr({
                title: t('unsupported', 'Unsupported'),
                'aria-label': t('unsupportedShort', 'Unsupported'),
            })
            .appendTo(heading)
    }

    const values = $('<div class="nv-values">').appendTo(block)
    const error = warn(block, '')
    const advancedOnly =
        isDynamic(props.format) ||
        isBinaryFormat(props.format) ||
        Object.values({ ...row, ...state }).some(
            (value) =>
                typeof value === 'string' &&
                isDynamic(value) &&
                !SIMPLE_VARIABLE.test(value)
        )
    if (advancedOnly) viewJSON(block)

    const required = entry.group === 'Required'
    const removeLabel = `${required ? t('reset', 'Reset') : 'Remove'} ${key}`
    const clear = button(heading, required ? '↺' : '×', () => {
        opened.delete(key)
        fallbacks.delete(key)
        delete doc[key]
        save(true)
    })
        .addClass('nv-remove')
        .attr({ 'aria-label': removeLabel, title: removeLabel })
        .toggle(!required || Object.hasOwn(doc, key))

    const summary = () => {
        const format = isDynamic(props.format)
            ? 'env'
            : String(props.format ?? '')
        const tag = [format, group].filter(Boolean).join(' · ')
        role.text(tag).attr('title', tag)
        const overrideCount = Object.keys(row).filter(
            (prop) => prop !== '_nrchkb'
        ).length
        const label = `${overrideCount} ${
            overrideCount === 1
                ? t('override', 'override')
                : t('overrides', 'overrides')
        }`
        count
            .text(label)
            .attr({
                title: label,
                'aria-label': label,
                'data-total': overrideCount,
            })
            .toggle(overrideCount > 0)
        line.toggleClass(
            'nv-active',
            Boolean(state.startup) && state.startup !== 'normal'
        )
        if (state.startup === 'default' && state.defaultValue === undefined) {
            line.find('.red-ui-typedInput-type-label')
                .text(t('default', 'Default'))
                .removeAttr('title')
        }
        if (state.startup === 'default' && state.defaultValue !== undefined) {
            const text = `${t('default', 'Default')}: ${
                state.defaultValue === ''
                    ? '""'
                    : (describeValue(state.defaultValue) ?? '')
            }`
            line.find('.red-ui-typedInput-type-label')
                .text(text)
                .attr('title', text)
        }
    }

    const update = (
        target: Record<string, unknown>,
        prop: string,
        value: unknown,
        refresh: boolean
    ) => {
        if (value === undefined) delete target[prop]
        else target[prop] = value
        if (
            prop === 'startup' ||
            (prop === 'defaultValue' && value === undefined)
        ) {
            fallbacks.delete(key)
        }
        if (target === state) {
            if (Object.keys(state).length) row._nrchkb = state
            else delete row._nrchkb
        }
        storeRow(doc, key, row, required)
        if (required) clear.toggle(Object.hasOwn(doc, key))
        Object.assign(props, { ...entry.props, ...row })
        if (target === row && value === undefined) {
            props[prop] = entry.props[prop]
        }
        error.text(problem(props, state, t))
        summary()
        save(refresh)
    }

    if (!entry.event && (!props.transient || isDynamic(props.transient))) {
        const modes = STARTUP_POLICIES.map((value) => ({
            value,
            label: t(value, value),
        }))
        createField(
            line,
            t('startup', 'Startup'),
            state.startup,
            'policy',
            modes,
            (value) => update(state, 'startup', value, true),
            t('normal', 'Normal')
        )
        if (
            state.startup === 'restore' &&
            state.defaultValue === undefined &&
            !fallbacks.has(key) &&
            !isBinaryFormat(props.format) &&
            !isDynamic(props.format)
        ) {
            button(heading, t('addFallback', '+ Fallback'), () => {
                fallbacks.add(key)
                render()
            }).addClass('nv-link nv-add-fallback')
        }
        if (
            state.startup === 'default' ||
            (state.startup === 'restore' &&
                (state.defaultValue !== undefined || fallbacks.has(key)))
        ) {
            if (isBinaryFormat(props.format) || isDynamic(props.format)) {
                $('<span class="nv-note">')
                    .text(t('binary', 'Edit the default in Manual.'))
                    .appendTo(values)
            } else {
                const kind: FieldKind =
                    props.format === 'bool'
                        ? 'bool'
                        : props.format === 'string'
                          ? 'str'
                          : 'num'
                const choices =
                    kind === 'num' &&
                    entry.labels.length &&
                    Array.isArray(props.validValues)
                        ? props.validValues.map((value) => ({
                              value: String(value),
                              label:
                                  entry.labels.find(
                                      (item) => item.value === String(value)
                                  )?.label ?? String(value),
                          }))
                        : undefined
                createField(
                    values,
                    state.startup === 'restore'
                        ? t('fallback', 'Fallback')
                        : t('default', 'Default'),
                    state.defaultValue,
                    kind,
                    choices,
                    (value) =>
                        update(
                            state,
                            'defaultValue',
                            value,
                            state.startup === 'restore' && value === undefined
                        ),
                    t('unset', 'Unset')
                )
            }
        }
    } else {
        const message = t(
            'event',
            'Event or transient value. State management is unavailable.'
        )
        if (state.startup && state.startup !== 'normal') warn(block, message)
        else $('<span class="nv-note">').text(message).appendTo(block)
    }

    summary()
    error.text(problem(props, state, t))

    const details = $('<div class="nv-details">')
        .appendTo(block)
        .toggle(opened.has(key))

    const updateHeader = () => {
        header
            .text(`${opened.has(key) ? '▾ ' : '▸ '}${key}`)
            .attr('title', key)
            .attr('aria-expanded', String(opened.has(key)))
    }
    updateHeader()

    if (unsupported) warn(details, t('unsupported', 'Unsupported'))
    if (
        props.sensitive ||
        !(Array.isArray(props.perms) && props.perms.includes('pr')) ||
        SENSITIVE_KEY_PATTERN.test(key)
    ) {
        $('<div class="nv-note">')
            .text(t('sensitive', 'Check sensitive values.'))
            .appendTo(details)
    }

    if (numericFormat(props.format)) {
        const unit =
            props.unit === entry.props.unit && !isDynamic(props.unit)
                ? props.unit
                : ''
        const range = [
            describeValue(props.minValue),
            describeValue(props.maxValue),
        ]
            .map((value) => value ?? '…')
            .join(' – ')
        if (props.minValue !== undefined || props.maxValue !== undefined) {
            const unitSuffix =
                unit === 'percentage'
                    ? '%'
                    : unit === 'celsius'
                      ? '°C'
                      : String(unit ?? '')
            $('<div class="nv-range">')
                .text(`${range} ${unitSuffix}`)
                .appendTo(details)
        }
    }

    let built = false
    const ensureBuilt = () => {
        if (built) return
        built = true
        buildPropertyEditors(ctx, details, row, entry, props, update)
    }

    header.on('click', ensureBuilt)
    if (opened.has(key)) ensureBuilt()
}

export function renderAdvancedView(ctx: EditorContext): void {
    const { doc, meta, panel, opened, t, button, render, restoreNote } = ctx
    const rows = advancedRows(doc, meta.entries)

    renderPicker(ctx, rows)

    if (rows.size > 4) {
        const actions = $('<div class="nv-actions">').appendTo(panel)
        button(actions, t('collapse', 'Collapse all'), () => {
            opened.clear()
            render()
        }).addClass('nv-link')
        button(actions, t('expandChanged', 'Expand non-default'), () => {
            opened.clear()
            for (const [key, row] of rows) {
                if (nonDefault(row)) opened.add(key)
            }
            render()
        }).addClass('nv-link')
    }

    for (const [key, row] of rows) {
        renderAdvancedRow(ctx, key, row)
    }
    restoreNote()
}
