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
import { isDynamic } from './template-json'
import {
    type CatalogueEntry,
    type CharacteristicProps,
    type CharacteristicRow,
    type CharacteristicState,
    type EditorContext,
    type FieldKind,
    type FieldOption,
    GROUPS,
    SIMPLE_VARIABLE,
    STARTUP_POLICIES,
} from './types'

const SENSITIVE_KEY_PATTERN =
    /Motion|Occupancy|Identify|HoldPosition|Camera|Pairing|ControlPoint/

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

function renderPicker(
    ctx: EditorContext,
    rows: Map<string, CharacteristicRow>
): void {
    const { doc, meta, entries, panel, t, button, warn, save } = ctx
    const bar = $('<div class="nv-picker">').appendTo(panel)
    const searchToggle = button(bar, '', () => {
        search.toggle()
        searchToggle.attr('aria-expanded', String(search.is(':visible')))
        if (search.is(':visible')) search.trigger('focus')
        else search.val('').trigger('input')
    }).attr({
        'aria-label': t('search', 'Search'),
        title: t('search', 'Search'),
        'aria-expanded': 'false',
    })
    searchToggle.append($('<span aria-hidden="true">⌕</span>'))

    const search = $('<input type="search">')
        .hide()
        .attr({
            placeholder: t('search', 'Search'),
            'aria-label': t('search', 'Search'),
        })
        .appendTo(bar)

    const select = $('<select>')
        .attr('aria-label', t('choose', 'Characteristic'))
        .appendTo(bar)

    const filter = () => {
        select.empty()
        const query = search.val().toLowerCase().replace(/\s/g, '')
        if (!query) {
            $('<option>')
                .val('')
                .text(t('choose', 'Choose characteristic…'))
                .appendTo(select)
        }
        for (const group of GROUPS) {
            const items = meta.entries.filter(
                (entry) =>
                    entry.group === group &&
                    !rows.has(entry.key) &&
                    entry.key.toLowerCase().includes(query)
            )
            if (!items.length) continue
            const groupLabel =
                group === 'Other'
                    ? t('otherPicker', 'Other — may not work with this service')
                    : t(group.toLowerCase(), group)
            const optgroup = $('<optgroup>')
                .attr('label', groupLabel)
                .appendTo(select)
            for (const entry of items) {
                $('<option>').val(entry.key).text(entry.key).appendTo(optgroup)
            }
        }
        if (!select.find('optgroup').length) {
            select
                .empty()
                .append($('<option>').val('').text(t('noMatch', 'No matches')))
        }
        select.trigger('change')
    }

    search.on('input', filter)

    const add = button(bar, '+', () => {
        const key = select.val()
        if (key) {
            doc[key] = {}
            save(true)
        }
    }).attr('aria-label', t('add', '+ Add'))

    const compatibility = warn(panel, '').attr('role', 'status')
    select.on('change', () => {
        compatibility.text(
            entries.get(select.val())?.group === 'Other'
                ? t(
                      'unsupported',
                      'This service may not support this characteristic.'
                  )
                : ''
        )
        add.prop('disabled', !select.val())
        select.attr('title', select.val() || '')
    })
    filter()

    const populate = $('<select>')
        .attr('aria-label', t('populate', 'Populate…'))
        .appendTo(bar)
    for (const title of [
        t('populate', 'Populate…'),
        t('optional', 'Optional'),
    ]) {
        $('<option>').text(title).appendTo(populate)
    }
    populate.on('change', () => {
        const populateEl = populate[0] as HTMLSelectElement
        if (!populateEl.selectedIndex) return
        let changed = false
        for (const entry of meta.entries) {
            if (entry.group === 'Optional' && !Object.hasOwn(doc, entry.key)) {
                doc[entry.key] = {}
                changed = true
            }
        }
        if (changed) save(true)
        else populateEl.selectedIndex = 0
    })
}

function buildPropertyEditors(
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
