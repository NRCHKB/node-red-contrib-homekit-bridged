import { getPluginDefaultConfig } from './plugin-config'
import type { Entry, Plugin } from './types'
export function pluginPicker(
    availablePlugins: Plugin[],
    selectServiceName: JQuery,
    readPluginsFromList: () => Entry[],
    addPluginEntry: (entry: Entry) => void
) {
    const getPluginMetadata = function (id: string) {
        return availablePlugins.find(function (entry) {
            return entry.id === id
        })
    }

    const getPluginDisplayLabel = function (plugin: Plugin) {
        if (!plugin) {
            return ''
        }

        const hasDisplayNameCollision =
            availablePlugins.filter(function (entry) {
                return entry.displayName === plugin.displayName
            }).length > 1

        return hasDisplayNameCollision
            ? plugin.displayName + ' (' + plugin.packageName + ')'
            : plugin.displayName
    }

    const getPluginPrerequisiteServiceNames = function (plugin: Plugin) {
        return plugin &&
            plugin.prerequisites &&
            Array.isArray(plugin.prerequisites.serviceNames)
            ? plugin.prerequisites.serviceNames
            : []
    }

    const isPluginCompatibleWithSelectedService = function (plugin: Plugin) {
        const serviceNames = getPluginPrerequisiteServiceNames(plugin)
        return (
            serviceNames.length === 0 ||
            serviceNames.includes(String(selectServiceName.val()))
        )
    }

    const allowsAnotherPluginInstance = function (
        plugin: Plugin,
        selectedId: string
    ) {
        if (!plugin || plugin.multipleInstances !== false || !selectedId) {
            return true
        }

        return (
            readPluginsFromList().filter(function (entry) {
                return entry.id === selectedId
            }).length === 0
        )
    }

    const renderCompatibilityText = function (plugin: Plugin) {
        const serviceNames = getPluginPrerequisiteServiceNames(plugin)

        if (!serviceNames.length) {
            return nrchkbText(
                'plugins.worksWithAnyService',
                'Works with any service'
            )
        }

        return (
            nrchkbText('plugins.worksWith', 'Works with:') +
            ' ' +
            serviceNames.join(', ')
        )
    }

    const renderMultipleInstancesText = function (plugin: Plugin) {
        return plugin && plugin.multipleInstances === false
            ? nrchkbText('plugins.singleInstance', 'Single instance')
            : nrchkbText(
                  'plugins.multipleInstancesAllowed',
                  'Multiple instances allowed'
              )
    }

    const getPluginSectionId = function (entry: Entry, index: number) {
        return (
            'node-input-plugin-section-' +
            (entry.id || 'plugin').replace(/[^a-zA-Z0-9_-]/g, '-') +
            '-' +
            index
        )
    }

    const renderPluginDetails = function (plugin: Plugin) {
        const upstream = plugin.upstream
        const capabilities = Object.entries(plugin.capabilities ?? {})
            .filter(([, enabled]) => enabled === true)
            .map(([name]) => name)
            .join(', ')

        return (
            '<strong>' +
            $('<div>').text(plugin.displayName).html() +
            '</strong> ' +
            'v' +
            $('<div>').text(plugin.version).html() +
            ' ' +
            nrchkbText('plugins.by', 'by') +
            ' ' +
            $('<div>').text(plugin.author).html() +
            '<br>' +
            $('<div>').text(plugin.description).html() +
            '<br>' +
            '<small>' +
            $('<div>').text(renderCompatibilityText(plugin)).html() +
            '. ' +
            $('<div>').text(renderMultipleInstancesText(plugin)).html() +
            '.</small><br>' +
            (capabilities
                ? '<small>' +
                  nrchkbText('plugins.features', 'Features:') +
                  ' ' +
                  $('<div>').text(capabilities).html() +
                  '</small><br>'
                : '') +
            '<small>' +
            nrchkbText('plugins.package', 'Package:') +
            ' ' +
            $('<div>').text(plugin.packageName).html() +
            '</small>' +
            (upstream?.packageName
                ? '<br><small>' +
                  nrchkbText('plugins.usesUpstream', 'Uses upstream') +
                  ' ' +
                  $('<div>').text(upstream.packageName).html() +
                  (upstream.packageVersion
                      ? ' v' + $('<div>').text(upstream.packageVersion).html()
                      : '') +
                  '. ' +
                  nrchkbText(
                      'plugins.upstreamCredit',
                      'Upstream authors are credited for the original plugin, not this NRCHKB integration.'
                  ) +
                  '</small>'
                : '')
        )
    }

    const openAddPluginDialog = function () {
        const dialog = $('<div/>', { class: 'nrchkb-plugin-picker' })

        $('<div/>', { class: 'nrchkb-plugin-picker-warning' })
            .text(
                nrchkbText(
                    'plugins.experimentalWarning',
                    'The NRCHKB plugin system is experimental and may change in future releases.',
                    'service2'
                )
            )
            .appendTo(dialog)

        availablePlugins.forEach(function (plugin) {
            const compatible = isPluginCompatibleWithSelectedService(plugin)
            const duplicateAllowed = allowsAnotherPluginInstance(
                plugin,
                plugin.id
            )
            const disabled = !compatible || !duplicateAllowed
            const reason = !compatible
                ? nrchkbText(
                      'plugins.notCompatibleWith',
                      'Not compatible with'
                  ) +
                  ' ' +
                  (selectServiceName.val() ||
                      nrchkbText('plugins.thisService', 'this service'))
                : !duplicateAllowed
                  ? nrchkbText('plugins.alreadyAdded', 'Already added')
                  : renderCompatibilityText(plugin)
            const item = $('<button/>', {
                class: 'nrchkb-plugin-picker-item',
                'aria-label': getPluginDisplayLabel(plugin) + '. ' + reason,
                disabled,
                type: 'button',
            }).appendTo(dialog)

            $('<div/>', { class: 'nrchkb-plugin-picker-title' })
                .append(
                    $('<span/>').text(getPluginDisplayLabel(plugin)),
                    $('<span/>').text('v' + plugin.version)
                )
                .appendTo(item)
            $('<div/>', { class: 'nrchkb-plugin-picker-description' })
                .text(plugin.description)
                .appendTo(item)
            $('<div/>', { class: 'nrchkb-plugin-picker-meta' })
                .text(reason + ' · ' + renderMultipleInstancesText(plugin))
                .appendTo(item)

            if (!disabled) {
                const addSelectedPlugin = function () {
                    addPluginEntry({
                        id: plugin.id,
                        automatic: false,
                        modified: true,
                        config: getPluginDefaultConfig(plugin),
                    })
                    dialog.dialog('close')
                }

                item.on('click', addSelectedPlugin)
            }
        })

        if (!availablePlugins.length) {
            $('<div/>', { class: 'nrchkb-plugin-empty' })
                .text(
                    nrchkbText(
                        'plugins.noneRegistered',
                        'No plugins are registered.'
                    )
                )
                .appendTo(dialog)
        }

        dialog.dialog({
            modal: true,
            resizable: false,
            width: Math.min(560, ($(window).width() ?? 640) - 80),
            title: nrchkbText('plugins.addPlugin', 'Add plugin'),
            close: function () {
                dialog.dialog('destroy').remove()
            },
            buttons: {
                [nrchkbText('common.cancel', 'Cancel')]: function () {
                    $(this).dialog('close')
                },
            },
        })
    }

    return {
        getPluginMetadata,
        getPluginDisplayLabel,
        getPluginSectionId,
        isPluginCompatibleWithSelectedService,
        allowsAnotherPluginInstance,
        renderPluginDetails,
        openAddPluginDialog,
    }
}
