import {
    buildCameraPluginEntry,
    getPluginDefaultConfig,
    normalizePlugins,
    readPluginConfig,
} from './plugin-config'
import { pluginDraft } from './plugin-draft'
import { bindPluginEvents } from './plugin-events'
import { pluginPicker } from './plugin-picker'
import { pluginRenderer } from './plugin-renderer'
import { pluginSlots } from './plugin-slots'
import { type Entry, type Plugin, pluginData, type ServiceNode } from './types'
export function mountPlugins(
    node: ServiceNode,
    selectServiceName: JQuery,
    cameraPluginId: string,
    scrollEditorSectionIntoView: (element: HTMLElement) => void
) {
    const availablePlugins: Plugin[] = []

    const draft = pluginDraft(node)
    const pluginInput = $('#node-input-plugins')
    const picker = pluginPicker(
        availablePlugins,
        selectServiceName,
        () => readPluginsFromList(),
        (entry) => addPluginEntry(entry),
        (open) => refreshPlugins(open)
    )
    const {
        getPluginMetadata,
        getPluginDisplayLabel,
        isPluginCompatibleWithSelectedService,
        allowsAnotherPluginInstance,
    } = picker
    const slots = pluginSlots(node)
    const { pluginSlotNames, getPluginSlotValue } = slots
    const readPluginsFromList = function () {
        const plugins: Entry[] = []
        const sections = pluginSections.find('.nrchkb-plugin-section')

        sections.each(function () {
            const section = $(this)
            const entry = pluginData(section, 'pluginEntry')
            if (!entry) return
            const id = entry.id

            if (!id) {
                return
            }

            const plugin = getPluginMetadata(id)

            if (!plugin?.editor?.sections?.length) {
                plugins.push(entry)
                return
            }
            plugins.push({
                ...entry,
                config: readPluginConfig(section, entry, plugin),
            })
        })

        return plugins
    }

    const syncPluginsInput = function () {
        const plugins = readPluginsFromList()
        node.plugins = plugins
        pluginInput.val(JSON.stringify(plugins))
    }

    const view = pluginRenderer(node, picker, slots, draft, syncPluginsInput)
    const { pluginSections, renderPluginSections } = view
    const getCameraPluginEntry = function () {
        return readPluginsFromList().find(function (entry) {
            return entry.id === cameraPluginId
        })
    }

    const ensureCameraPluginEntry = function () {
        if (!availablePlugins.length) {
            return
        }

        if (
            draft.shouldSeedCamera(
                selectServiceName.val(),
                getCameraPluginEntry()
            )
        ) {
            addPluginEntry(
                buildCameraPluginEntry(
                    node,
                    cameraPluginId,
                    getPluginMetadata(cameraPluginId),
                    getCameraPluginEntry()
                )
            )
            draft.markConfigured()
        }
    }

    let pluginRenderTimer: number
    const schedulePluginSectionsRefresh = function () {
        clearTimeout(pluginRenderTimer)
        pluginRenderTimer = window.setTimeout(renderPluginSections, 250)
    }

    const getFirstEmptyPluginSlot = function () {
        return pluginSlotNames.find(function (slot) {
            return !getPluginSlotValue(slot)
        })
    }

    const addConfigNodePlugin = function (plugin: Plugin) {
        const slot = getFirstEmptyPluginSlot()

        if (!slot) {
            RED.notify(
                nrchkbText(
                    'plugins.maxConfigNodes',
                    'This service already has the maximum number of plugin config nodes.'
                ),
                'warning'
            )
            return
        }

        if (!RED.editor || !RED.editor.editConfig) {
            RED.notify(
                nrchkbText(
                    'plugins.noConfigNodeEditor',
                    'This plugin does not provide a config node editor.'
                ),
                'warning'
            )
            return
        }

        window.NRCHKBPluginInstanceDraft = {
            pluginId: plugin.id,
            pluginConfig: getPluginDefaultConfig(plugin),
        }
        RED.editor.editConfig(
            slot,
            'homekit-plugin-instance',
            '_ADD_',
            'node-input',
            node
        )
        draft.markConfigured()
        schedulePluginSectionsRefresh()
    }

    const addPluginEntry = function (entry: Entry) {
        const plugin = getPluginMetadata(entry.id)

        if (!plugin) {
            RED.notify(
                nrchkbText(
                    'plugins.metadataUnavailable',
                    'Plugin metadata is not available.'
                ),
                'warning'
            )
            return
        }

        if (!isPluginCompatibleWithSelectedService(plugin)) {
            RED.notify(
                nrchkbText(
                    'plugins.notCompatible',
                    'Plugin is not compatible with this service.'
                ),
                'warning'
            )
            return
        }

        if (!allowsAnotherPluginInstance(plugin, entry.id)) {
            RED.notify(
                nrchkbText(
                    'plugins.onlyOnce',
                    'This plugin can only be added once to this node.'
                ),
                'warning'
            )
            return
        }

        if (plugin.attachment === 'config-node') {
            addConfigNodePlugin(plugin)
            return
        }

        node.plugins = readPluginsFromList().concat([entry])
        draft.markConfigured()
        renderPluginSections()
        syncPluginsInput()
    }

    const setPluginEntries = function (plugins: ServiceNode['plugins']) {
        node.plugins = normalizePlugins(plugins)
        renderPluginSections()
        syncPluginsInput()
    }

    bindPluginEvents(
        node,
        picker,
        slots,
        view,
        draft,
        syncPluginsInput,
        schedulePluginSectionsRefresh,
        scrollEditorSectionIntoView
    )

    setPluginEntries(node.plugins)

    let revision = 0
    let initialized = false
    function refreshPlugins(open?: () => void) {
        const request = ++revision
        $.getJSON('nrchkb/plugins', function (plugins: Plugin[]) {
            if (request !== revision) return
            if (pluginInput[0] !== $('#node-input-plugins')[0]) return
            const commands = new Set(
                plugins
                    .filter((p) => p.capabilities?.commands === true)
                    .map((p) => p.id)
            )
            pluginInput.data(
                'hasCommands',
                function (value: unknown, slots: string[]) {
                    return (
                        normalizePlugins(value).some((entry) =>
                            commands.has(entry?.id)
                        ) ||
                        slots.some((id) =>
                            commands.has(RED.nodes.node(id)?.pluginId ?? '')
                        )
                    )
                }
            )
            availablePlugins.splice(0, availablePlugins.length, ...plugins)
            availablePlugins.sort(function (left, right) {
                return getPluginDisplayLabel(left).localeCompare(
                    getPluginDisplayLabel(right),
                    undefined,
                    {
                        numeric: true,
                        sensitivity: 'base',
                    }
                )
            })
            if (initialized) {
                open?.()
                return
            }
            initialized = true
            if (selectServiceName.val() === 'Camera') {
                ensureCameraPluginEntry()
            }
            renderPluginSections()

            syncPluginsInput()
            open?.()
        }).fail(() => {
            if (
                request !== revision ||
                pluginInput[0] !== $('#node-input-plugins')[0]
            )
                return
            RED.notify(
                nrchkbText(
                    'plugins.metadataLoadFailed',
                    'Unable to load NRCHKB plugin metadata.'
                ),
                'warning'
            )
            open?.()
        })
    }
    refreshPlugins()

    return {
        ensureCameraPluginEntry,
        setPluginEntries,
        readPluginsFromList,
        syncPluginsInput,
    }
}
