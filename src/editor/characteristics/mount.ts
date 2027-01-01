import { renderAdvancedView } from './advanced-view'
import { renderBasicView } from './basic-view'
import { openingMode, problem } from './model'
import { inspect, serialize } from './template-json'
import type {
    CatalogueEntry,
    CatalogueMeta,
    CharacteristicDocument,
    EditorContext,
    EditorMode,
    Translator,
    ValidationIssue,
} from './types'

function renderDiagnostics(
    notice: JQueryObject,
    input: JQueryObject,
    section: JQueryObject,
    source: string,
    issues: ValidationIssue[],
    invalid: boolean,
    button: EditorContext['button'],
    t: Translator
): void {
    section.prop('open', true)
    notice.toggleClass('nv-error', invalid)
    $('<strong>')
        .text(
            `${invalid ? `${t('syntax', 'Invalid JSON.')} ` : ''}${t(
                'blocked',
                'Basic and Advanced unavailable'
            )}`
        )
        .appendTo(notice)

    for (const { offset, path, reason } of issues) {
        const lines = source.slice(0, offset).split('\n')
        const location = `${path ? `${path} · ` : ''}${lines.length}:${
            (lines.at(-1)?.length ?? 0) + 1
        }`
        const item = $('<div>').appendTo(notice)
        button(item, location, () => {
            const inputEl = input[0] as HTMLTextAreaElement
            input.trigger('focus')
            inputEl.setSelectionRange(offset, offset + 1)
            inputEl.scrollTop = Math.max(
                0,
                (lines.length - 3) *
                    (Number.parseFloat(input.css('line-height')) || 18)
            )
        }).addClass('nv-link')
        $('<span>').text(reason).appendTo(item)
    }
}

export function mount(input: JQueryObject, t: Translator): void {
    const service = $('#node-input-serviceName')
    const root = $('<div>').addClass('nrchkb-values').insertAfter(input)
    const button = (parent: JQueryObject, label: string, onClick: () => void) =>
        $('<button type="button" class="red-ui-button">')
            .text(label)
            .on('click', onClick)
            .appendTo(parent)
    const warn = (parent: JQueryObject, message: string) =>
        $('<div class="nv-warning">').text(message).appendTo(parent)

    const section = input.closest('details')
    const count = section.find('.nv-configured')
    const tabs = $('<div class="nv-line">').appendTo(root)
    const modes = new Map<EditorMode, JQueryObject>()
    for (const label of ['Basic', 'Advanced', 'Manual'] as const) {
        const id = label.toLowerCase() as EditorMode
        modes.set(
            id,
            button(tabs, t(id, label), () => show(id))
        )
    }

    const notice = $('<div role="status">').appendTo(root)
    input.insertAfter(notice)
    const panel = $('<div>').appendTo(root)
    const expand = button(tabs, '↗ JSON', () =>
        RED.editor.editJSON({
            value: input.val(),
            focus: true,
            complete: (value) => input.val(value).trigger('change'),
        })
    )

    const opened = new Set<string>()
    const fallbacks = new Set<string>()
    let doc: CharacteristicDocument = {}
    let meta: CatalogueMeta | undefined
    let entries = new Map<string, CatalogueEntry>()
    let requestSeq = 0
    let mode: EditorMode | undefined
    let optionalOpen: boolean | undefined

    const updateCount = () => {
        const total = Object.keys(doc).length
        count.text(`(${total} ${t('configured', 'configured')})`)
    }

    const restoreNote = () => {
        if (
            Object.values(doc).some((row) => row._nrchkb?.startup === 'restore')
        ) {
            $('<div class="nv-note">')
                .text(
                    t(
                        'restoreNote',
                        'Restore may show stale state. Events and transient values are excluded.'
                    )
                )
                .appendTo(panel)
        }
    }

    const viewJSON = (parent: JQueryObject) => {
        button(parent, t('viewJson', 'View in Manual'), () => {
            show('manual')
            input.trigger('focus')
        }).addClass('nv-link')
    }

    const render = () => {
        panel.empty()
        if (!meta) return
        const ctx: EditorContext = {
            doc,
            meta,
            entries,
            panel,
            input,
            opened,
            fallbacks,
            getOptionalOpen: () => optionalOpen,
            setOptionalOpen: (open) => {
                optionalOpen = open
            },
            t,
            button,
            warn,
            viewJSON,
            show,
            save,
            render,
            restoreNote,
        }
        if (mode === 'basic') renderBasicView(ctx)
        else renderAdvancedView(ctx)
    }

    const show = (next?: EditorMode) => {
        notice.empty().removeClass('nv-error')
        const source = input.val()
        const { doc: parsed, issues, invalid } = inspect(source, t)
        const blocked = issues.length > 0 || !meta
        let targetMode = next
        if (blocked) targetMode = 'manual'
        count.empty()

        if (issues.length) {
            renderDiagnostics(
                notice,
                input,
                section,
                source,
                issues,
                invalid,
                button,
                t
            )
        } else if (!meta) {
            notice.text(
                t('unavailable', 'Catalogue unavailable. Edit JSON directly.')
            )
        } else {
            doc = parsed ?? {}
            updateCount()
            targetMode ??= openingMode(doc, entries)
            const hasProblem = Object.entries(doc).some(([key, row]) => {
                const entry = entries.get(key)
                return (
                    entry &&
                    problem({ ...entry.props, ...row }, row._nrchkb ?? {}, t)
                )
            })
            if (hasProblem) section.prop('open', true)
        }

        mode = targetMode
        const manual = mode === 'manual'
        panel.toggle(!manual)
        input.toggle(manual)
        expand.toggle(manual)
        for (const [id, tab] of modes) {
            tab.prop('disabled', blocked && id !== 'manual')
                .toggleClass('selected', mode === id)
                .attr('aria-pressed', String(mode === id))
        }
        if (!manual) render()
    }

    const save = (refresh: boolean) => {
        input.val(serialize(doc)).trigger('change')
        updateCount()
        if (!refresh) return

        const active = document.activeElement
        const currentMode = mode
        setTimeout(() => {
            if (
                mode !== currentMode ||
                mode === 'manual' ||
                !root[0].isConnected
            ) {
                return
            }
            const shouldRestoreFocus =
                mode === 'basic' &&
                active instanceof HTMLElement &&
                active === document.activeElement &&
                panel[0].contains(active)
            const focusKey = shouldRestoreFocus
                ? $(active).closest('.nv-simple').find('label').attr('title')
                : undefined
            render()
            if (focusKey && active instanceof HTMLElement) {
                const line = panel
                    .find('.nv-simple label')
                    .filter(function () {
                        return (this as HTMLLabelElement).title === focusKey
                    })
                    .parent()
                const target = line.find(active.tagName).first()
                if (target.is(':visible')) target.trigger('focus')
                else panel.find('.nv-unused summary').trigger('focus')
            }
        }, 0)
    }

    input.on('input.nrchkbValues change.nrchkbValues', () => {
        if (mode === 'manual') show('manual')
    })

    const load = () => {
        const seq = ++requestSeq
        optionalOpen = undefined
        $.getJSON<CatalogueMeta>('nrchkb/characteristics', {
            service: service.val(),
        })
            .done((data) => {
                if (seq !== requestSeq || !root[0].isConnected) return
                meta = data
                entries = new Map(
                    meta.entries.map((entry) => [entry.key, entry])
                )
                show(mode)
            })
            .fail(() => {
                if (seq === requestSeq) {
                    meta = undefined
                    show('manual')
                }
            })
    }

    service.on('change.nrchkbValues', load)
    load()
}
