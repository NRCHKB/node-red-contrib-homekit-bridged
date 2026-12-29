import {
    friendly,
    hiddenSettings,
    isBinaryFormat,
    isStartupPolicy,
    problem,
    storeRow,
} from './model'
import { isDynamic } from './template-json'
import {
    type CatalogueEntry,
    type CharacteristicProps,
    type CharacteristicState,
    type EditorContext,
    STARTUP_POLICIES,
} from './types'

const UNIT_SYMBOLS: Record<string, string> = {
    percentage: '%',
    celsius: '°C',
    arcdegrees: '°',
    seconds: 's',
    lux: 'lx',
}

function renderBasicValue(
    parent: JQueryObject,
    name: string,
    entry: CatalogueEntry,
    props: CharacteristicProps,
    current: unknown,
    onChange: (value: unknown) => void,
    t: EditorContext['t']
): void {
    const isBool = props.format === 'bool'
    const isString = props.format === 'string'
    const choices = isBool
        ? [
              { value: 'false', label: t('off', 'Off') },
              { value: 'true', label: t('on', 'On') },
          ]
        : !isString && entry.labels.length
          ? entry.labels.filter(
                (item) =>
                    !Array.isArray(props.validValues) ||
                    props.validValues.includes(Number(item.value))
            )
          : []

    const input = $(choices.length ? '<select>' : '<input>')
        .attr('aria-label', `${name} · ${t('initial', 'Set initial value')}`)
        .appendTo(parent)

    if (choices.length) {
        $('<option>').val('').text('—').appendTo(input)
        for (const { value, label } of choices) {
            const title = isBool
                ? label
                : label
                      .toLowerCase()
                      .replaceAll('_', ' ')
                      .replace(/\b\w/g, (ch) => ch.toUpperCase())
            $('<option>').val(value).text(title).appendTo(input)
        }
    } else if (!isString) {
        input.attr({
            type: 'number',
            step:
                typeof props.minStep === 'number' &&
                Number.isFinite(props.minStep)
                    ? props.minStep
                    : 'any',
        })
        if (
            typeof props.minValue === 'number' &&
            Number.isFinite(props.minValue)
        ) {
            input.attr('min', props.minValue)
        }
        if (
            typeof props.maxValue === 'number' &&
            Number.isFinite(props.maxValue)
        ) {
            input.attr('max', props.maxValue)
        }
        if (typeof props.unit === 'string' && !isDynamic(props.unit)) {
            $('<span>')
                .text(UNIT_SYMBOLS[props.unit] ?? props.unit)
                .appendTo(parent)
        }
    } else {
        input.attr('type', 'text')
        if (
            typeof props.maxLen === 'number' &&
            Number.isSafeInteger(props.maxLen) &&
            props.maxLen >= 0
        ) {
            input.attr('maxlength', props.maxLen)
        }
    }

    input
        .val(current === undefined ? '' : String(current))
        .on('input change', () => {
            const raw = input.val()
            if (isString) {
                onChange(raw)
            } else if (!raw) {
                onChange(undefined)
            } else if (isBool) {
                onChange(raw === 'true')
            } else {
                const numeric = Number(raw)
                const valid =
                    Number.isFinite(numeric) &&
                    (!Number.isInteger(numeric) ||
                        Number.isSafeInteger(numeric))
                onChange(valid ? numeric : undefined)
            }
        })
}

function renderBasicRow(
    ctx: EditorContext,
    parent: JQueryObject,
    key: string,
    entry: CatalogueEntry | undefined
): void {
    const {
        doc,
        opened,
        fallbacks,
        panel,
        input,
        t,
        button,
        warn,
        show,
        save,
    } = ctx
    const required = entry?.group === 'Required'
    const enabled = required || Object.hasOwn(doc, key)
    const block = $('<div class="nv-block">').appendTo(parent)
    const line = $('<div class="nv-simple">').appendTo(block)
    const label = $('<label class="nrchkb-checkbox-label">')
        .attr('title', key)
        .appendTo(line)
    const check = $('<input type="checkbox">')
        .prop({ checked: enabled, disabled: required })
        .appendTo(label)
    const name = !entry || entry.group === 'Custom' ? key : friendly(key)
    $('<span>').text(name).appendTo(label)

    const row = Object.hasOwn(doc, key) ? doc[key] : {}
    const hidden = hiddenSettings(row, entry)

    check.on('change', () => {
        if (check.prop('checked')) {
            doc[key] = {}
        } else {
            if (
                (hidden.length || !entry) &&
                !window.confirm(
                    `${name} — ${t(
                        'removeHidden',
                        'Remove this characteristic and all its advanced settings?'
                    )}`
                )
            ) {
                check.prop('checked', true)
                return
            }
            delete doc[key]
            opened.delete(key)
            fallbacks.delete(key)
        }
        save(true)
    })

    if (!enabled) return

    const state: CharacteristicState = row._nrchkb ?? {}
    const policy = state.startup === undefined ? 'normal' : state.startup
    const props: CharacteristicProps = { ...entry?.props, ...row }
    const binary = isBinaryFormat(props.format)
    const manual =
        !entry ||
        (!isDynamic(policy) && !isStartupPolicy(policy)) ||
        (binary && policy === 'default')
    const readonly =
        manual ||
        isDynamic(policy) ||
        isDynamic(props.format) ||
        isDynamic(props.transient) ||
        (policy === 'default' && isDynamic(state.defaultValue))

    const commit = (refresh: boolean) => {
        if (Object.keys(state).length) row._nrchkb = state
        else delete row._nrchkb
        storeRow(doc, key, row, required)
        save(refresh)
    }

    if (!readonly && !entry.event && !props.transient) {
        const select = $('<select>')
            .attr('aria-label', `${name} · ${t('startup', 'Startup')}`)
            .appendTo(line)
        const titles = [
            t('normal', 'Normal'),
            t('initial', 'Set initial value'),
            t('last', 'Restore last value'),
            t('first', 'Wait for first update'),
        ]
        STARTUP_POLICIES.forEach((value, index) => {
            if (!binary || value !== 'default') {
                $('<option>').val(value).text(titles[index]).appendTo(select)
            }
        })
        select.val(String(policy)).on('change', () => {
            const next = select.val()
            if (next === policy) return
            if (
                state.defaultValue !== undefined &&
                policy !== 'default' &&
                !window.confirm(
                    `${name} — ${t(
                        'discard',
                        'Changing startup removes the hidden fallback. Keep all other settings and continue?'
                    )}`
                )
            ) {
                select.val(String(policy))
                return
            }
            delete state.defaultValue
            if (next === 'normal') delete state.startup
            else state.startup = next
            fallbacks.delete(key)
            commit(true)
        })
        if (policy === 'wait') {
            warn(
                block,
                t(
                    'waitNote',
                    'HomeKit reads fail until the first valid update.'
                )
            )
        }
    } else if (!readonly) {
        $('<small>')
            .text(
                t(
                    'event',
                    'Event or transient value. State management is unavailable.'
                )
            )
            .appendTo(line)
    }

    if (hidden.length || readonly) {
        const detail =
            hidden
                .map((setting) =>
                    setting === 'defaultValue' && policy === 'restore'
                        ? t('fallback', 'Fallback')
                        : t(setting, setting)
                )
                .join(', ') || key
        const hint = `${
            manual ? t('manual', 'Manual') : t('advanced', 'Advanced')
        } · ${detail}`
        const buttonLabel = readonly
            ? manual
                ? t('manual', 'Manual')
                : t('advanced', 'Advanced')
            : '⚙'
        button(line, buttonLabel, () => {
            if (manual) {
                show('manual')
                input.trigger('focus')
            } else {
                opened.add(key)
                show('advanced')
                const target = panel.find('.nv-title').filter(function () {
                    return $(this).attr('title') === key
                })
                target.trigger('focus')
                target[0]?.scrollIntoView({ block: 'nearest' })
            }
        })
            .addClass('nv-link nv-settings')
            .attr({ title: hint, 'aria-label': `${name} · ${hint}` })
    }

    if (!entry) return

    const error = warn(block, problem(props, state, t))
    if (!readonly && !entry.event && !props.transient && policy === 'default') {
        const controls = $('<div class="nv-values">').insertBefore(error)
        renderBasicValue(
            controls,
            name,
            entry,
            props,
            state.defaultValue,
            (value) => {
                if (value === undefined) delete state.defaultValue
                else state.defaultValue = value
                error.text(problem(props, state, t))
                commit(false)
            },
            t
        )
    }
}

export function renderBasicView(ctx: EditorContext): void {
    const { doc, meta, entries, panel, t } = ctx
    const unused: CatalogueEntry[] = []

    for (const group of ['Required', 'Optional'] as const) {
        for (const entry of meta.entries) {
            if (entry.group !== group) continue
            if (group === 'Optional' && !Object.hasOwn(doc, entry.key)) {
                unused.push(entry)
            } else {
                renderBasicRow(ctx, panel, entry.key, entry)
            }
        }
    }

    if (unused.length) {
        const list = $('<details class="nv-unused">')
            .prop('open', ctx.getOptionalOpen() ?? unused.length <= 5)
            .appendTo(panel)
        $('<summary>')
            .text(`${t('optional', 'Optional')} (${unused.length})`)
            .appendTo(list)
        list.on('toggle', () => {
            if (list[0].isConnected) ctx.setOptionalOpen(list.prop('open'))
        })
        for (const entry of unused) renderBasicRow(ctx, list, entry.key, entry)
    }

    const extra = Object.keys(doc).filter((key) => {
        const group = entries.get(key)?.group
        return group !== 'Required' && group !== 'Optional'
    })
    if (extra.length) {
        $('<div class="nv-note">')
            .text(t('additional', 'Additional'))
            .appendTo(panel)
        for (const key of extra) {
            renderBasicRow(ctx, panel, key, entries.get(key))
        }
    }

    ctx.restoreNote()
}
