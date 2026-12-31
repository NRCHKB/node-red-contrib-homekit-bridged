import { type CharacteristicRow, type EditorContext, GROUPS } from './types'
export function renderPicker(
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
