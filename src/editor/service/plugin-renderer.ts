import { renderPluginActions } from './plugin-actions'
import { mergePluginConfig, normalizePlugins } from './plugin-config'
import type { pluginDraft } from './plugin-draft'
import {
    bindPluginVisibility,
    loadDynamicPluginSelect,
    renderPluginField,
} from './plugin-fields'
import { pluginPicker } from './plugin-picker'
import { pluginSlots } from './plugin-slots'
import {
    type Entry,
    isConfig,
    type Plugin,
    type ServiceNode,
    type SlotEntry,
} from './types'
export function pluginRenderer(
    node: ServiceNode,
    picker: ReturnType<typeof pluginPicker>,
    slots: ReturnType<typeof pluginSlots>,
    draft: ReturnType<typeof pluginDraft>,
    syncPluginsInput: () => void
) {
    const {
        renderPluginDetails,
        getPluginMetadata,
        getPluginDisplayLabel,
        getPluginSectionId,
    } = picker
    const { readPluginSlotEntries } = slots
    const { getInitialPluginEntry } = draft
    const pluginOverview = $('#node-input-plugin-overview')
    const pluginSections = $('#node-input-plugin-sections')
    const pluginCount = $('#node-input-plugin-count')
    const pluginSummaryList = $('#node-input-plugin-summary-list')
    const createPluginAbout = function (plugin: Plugin) {
        return $('<div/>', { class: 'nrchkb-plugin-about' }).html(
            renderPluginDetails(plugin)
        )
    }

    const renderPluginEditor = function (
        body: JQuery,
        entry: Entry,
        plugin: Plugin | undefined,
        section: JQuery
    ) {
        const editor = plugin?.editor
        const editorSections = editor?.sections ?? []
        if (entry.config !== undefined && !isConfig(entry.config)) return
        const config = mergePluginConfig(plugin, entry.config ?? {})

        if (plugin) body.append(createPluginAbout(plugin))

        if (!editorSections.length) {
            $('<div/>', { class: 'alert alert-info nrchkb-info' })
                .text(
                    nrchkbText(
                        'plugins.noEditorFields',
                        'This plugin does not provide editor fields.'
                    )
                )
                .appendTo(body)
            return
        }

        editorSections.forEach(function (editorSection) {
            let target = body
            if (typeof editorSection.collapsed === 'boolean') {
                const panel = $('<details/>', { class: 'nrchkb-section' })
                    .prop('open', !editorSection.collapsed)
                    .appendTo(body)
                $('<summary/>')
                    .text(editorSection.title ?? '')
                    .appendTo(panel)
                target = $('<div/>', { class: 'nrchkb-section-body' }).appendTo(
                    panel
                )
            }
            if (target === body && editorSection.title) {
                $('<div/>', { class: 'nrchkb-plugin-overview-name' })
                    .text(editorSection.title)
                    .appendTo(body)
            }

            if (editorSection.description) {
                $('<div/>', { class: 'nrchkb-plugin-empty' })
                    .text(editorSection.description)
                    .appendTo(target)
            }

            ;(editorSection.fields || []).forEach(function (field) {
                renderPluginField(target, section, field, config)
            })
        })

        bindPluginVisibility(section)
        if (plugin && editor?.actions)
            renderPluginActions(node, body, plugin, editor.actions)
        section.data('pluginEntry', $.extend(true, {}, entry, { config }))
        section.find('[data-plugin-dynamic-select="true"]').each(function () {
            loadDynamicPluginSelect(section, $(this), syncPluginsInput)
        })
    }

    const renderPluginSections = function () {
        pluginOverview.empty()
        pluginSections.empty()

        const entries = normalizePlugins(node.plugins)
        const configNodeEntries = readPluginSlotEntries()
        const allEntries = entries.concat(configNodeEntries)
        pluginCount.text(allEntries.length)

        if (!allEntries.length) {
            pluginSummaryList.text(
                nrchkbText('plugins.noPluginsAttached', 'No plugins attached')
            )
            $('<div/>', { class: 'nrchkb-plugin-empty' })
                .text(
                    nrchkbText(
                        'plugins.noPluginsAttachedSentence',
                        'No plugins attached.'
                    )
                )
                .appendTo(pluginOverview)
            return
        }

        const summaryNames = allEntries.map(function (entry) {
            const plugin = getPluginMetadata(entry.id)
            return plugin ? getPluginDisplayLabel(plugin) : entry.id
        })
        pluginSummaryList.text(summaryNames.join(', '))

        entries.forEach(function (entry, index) {
            const plugin = getPluginMetadata(entry.id)
            const title = plugin
                ? getPluginDisplayLabel(plugin) + ' v' + plugin.version
                : entry.id
            const sectionId = getPluginSectionId(entry, index)

            renderPluginOverviewItem(title, sectionId)

            const section = $('<details/>', {
                id: sectionId,
                class: 'nrchkb-section nrchkb-plugin-section',
                open: true,
            }).appendTo(pluginSections)
            section.data('pluginEntry', $.extend(true, {}, entry))
            section.data(
                'pluginInitialEntry',
                $.extend(true, {}, getInitialPluginEntry(entry, index) || {})
            )

            const summary = $('<summary/>').appendTo(section)
            $('<i/>', { class: 'fa fa-plug' }).appendTo(summary)
            $('<span/>', { class: 'nrchkb-plugin-title' })
                .text(title)
                .appendTo(summary)

            const body = $('<div/>', { class: 'nrchkb-section-body' }).appendTo(
                section
            )
            const toolbar = $('<div/>', {
                class: 'nrchkb-plugin-section-toolbar',
            }).appendTo(body)
            $('<button/>', {
                type: 'button',
                class: 'red-ui-button red-ui-button-small nrchkb-plugin-remove',
                'aria-label':
                    nrchkbText('plugins.removePlugin', 'Remove plugin') +
                    ' ' +
                    title,
                title: nrchkbText('plugins.removePlugin', 'Remove plugin'),
            })
                .append($('<i/>', { class: 'fa fa-remove' }))
                .appendTo(toolbar)

            renderPluginEditor(body, entry, plugin, section)
        })

        configNodeEntries.forEach(function (entry, index) {
            renderConfigNodePluginSection(
                entry,
                getPluginMetadata(entry.id),
                index
            )
        })
    }
    const renderPluginOverviewItem = function (
        title: string,
        sectionId: string,
        options?: SlotEntry
    ) {
        const overviewItem = $('<div/>', {
            class: 'nrchkb-plugin-overview-item',
        }).appendTo(pluginOverview)
        const overviewText = $('<div/>').appendTo(overviewItem)
        $('<div/>', { class: 'nrchkb-plugin-overview-name' })
            .text(title)
            .appendTo(overviewText)
        const overviewActions = $('<div/>', {
            class: 'nrchkb-plugin-overview-actions',
        }).appendTo(overviewItem)
        $('<button/>', {
            type: 'button',
            class: 'red-ui-button red-ui-button-small nrchkb-plugin-overview-edit',
            'aria-label':
                nrchkbText(
                    'plugins.editPluginSettingsFor',
                    'Edit plugin settings for'
                ) +
                ' ' +
                title,
            title: nrchkbText(
                'plugins.editPluginSettings',
                'Edit plugin settings'
            ),
            'data-target': sectionId,
            'data-slot': options && options.slot ? options.slot : '',
            'data-config-id':
                options && options.configNodeId ? options.configNodeId : '',
        })
            .append($('<i/>', { class: 'fa fa-pencil' }))
            .append(' ' + nrchkbText('common.edit', 'Edit'))
            .appendTo(overviewActions)
        $('<button/>', {
            type: 'button',
            class: 'red-ui-button red-ui-button-small nrchkb-plugin-overview-remove',
            'aria-label':
                nrchkbText('plugins.removePlugin', 'Remove plugin') +
                ' ' +
                title,
            title: nrchkbText('plugins.removePlugin', 'Remove plugin'),
            'data-target': sectionId,
            'data-slot': options && options.slot ? options.slot : '',
        })
            .append($('<i/>', { class: 'fa fa-remove' }))
            .append(' ' + nrchkbText('common.remove', 'Remove'))
            .appendTo(overviewActions)
    }

    const renderConfigNodePluginSection = function (
        entry: SlotEntry,
        plugin: Plugin | undefined,
        index: number
    ) {
        const title = plugin
            ? getPluginDisplayLabel(plugin) + ' v' + plugin.version
            : entry.id
        const sectionId =
            'node-input-plugin-config-section-' + entry.slot + '-' + index

        renderPluginOverviewItem(title, sectionId, entry)

        const section = $('<details/>', {
            id: sectionId,
            class: 'nrchkb-section nrchkb-plugin-section',
            open: true,
            'data-plugin-slot': entry.slot,
        }).appendTo(pluginSections)

        const summary = $('<summary/>').appendTo(section)
        $('<i/>', { class: 'fa fa-plug' }).appendTo(summary)
        $('<span/>', { class: 'nrchkb-plugin-title' })
            .text(title)
            .appendTo(summary)

        const body = $('<div/>', { class: 'nrchkb-section-body' }).appendTo(
            section
        )
        const toolbar = $('<div/>', {
            class: 'nrchkb-plugin-section-toolbar',
        }).appendTo(body)
        $('<button/>', {
            type: 'button',
            class: 'red-ui-button red-ui-button-small nrchkb-plugin-remove',
            'aria-label':
                nrchkbText('plugins.removePlugin', 'Remove plugin') +
                ' ' +
                title,
            title: nrchkbText('plugins.removePlugin', 'Remove plugin'),
            'data-slot': entry.slot,
        })
            .append($('<i/>', { class: 'fa fa-remove' }))
            .appendTo(toolbar)

        if (plugin) {
            body.append(createPluginAbout(plugin))
        }
    }

    return { pluginSections, pluginOverview, renderPluginSections }
}
