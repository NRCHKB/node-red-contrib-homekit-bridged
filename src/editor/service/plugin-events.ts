import { readPluginConfig } from './plugin-config'
import type { pluginDraft } from './plugin-draft'
import { loadDynamicPluginSelect } from './plugin-fields'
import { pluginPicker } from './plugin-picker'
import type { pluginRenderer } from './plugin-renderer'
import { pluginSlots } from './plugin-slots'
import { isSlot, pluginData, type ServiceNode } from './types'
export function bindPluginEvents(
    node: ServiceNode,
    picker: ReturnType<typeof pluginPicker>,
    slots: ReturnType<typeof pluginSlots>,
    view: ReturnType<typeof pluginRenderer>,
    draft: ReturnType<typeof pluginDraft>,
    syncPluginsInput: () => void,
    schedulePluginSectionsRefresh: () => void,
    scrollEditorSectionIntoView: (element: HTMLElement) => void
) {
    const { pluginSections, pluginOverview, renderPluginSections } = view
    const { getPluginMetadata, openAddPluginDialog } = picker
    const { pluginSlotNames, getPluginSlotValue } = slots
    function removeEntry(slot: string | undefined, section: JQuery) {
        draft.markConfigured()
        if (isSlot(slot)) {
            $('#node-input-' + slot)
                .val('_ADD_')
                .trigger('change')
            node[slot] = ''
        } else {
            section.remove()
            syncPluginsInput()
        }
        renderPluginSections()
    }
    pluginSections.on('click', '.nrchkb-plugin-remove', function (event) {
        event.preventDefault()
        event.stopPropagation()
        const section = $(this).closest('.nrchkb-plugin-section')
        const slot =
            $(this).attr('data-slot') || section.attr('data-plugin-slot')

        removeEntry(slot, section)
    })
    pluginSections.on(
        'change keyup',
        '[data-plugin-config-path]',
        function (event) {
            const section = $(this).closest('.nrchkb-plugin-section')
            const entry = pluginData(section, 'pluginEntry')
            if (!entry) return
            const plugin = getPluginMetadata(entry.id)
            const changedInput = $(event.target)
            const changedPath =
                changedInput.attr('data-plugin-config-path') || ''
            const changedField = pluginData(changedInput, 'pluginField')

            if (changedField?.type === 'dynamic-select') {
                changedInput.data(
                    'pluginDynamicValue',
                    changedInput.val() || ''
                )
            }

            entry.modified = true
            entry.config = readPluginConfig(section, entry, plugin)
            section.data('pluginEntry', entry)
            section
                .find('[data-plugin-dynamic-select="true"]')
                .each(function () {
                    const dynamicInput = $(this)
                    const dynamicField = pluginData(dynamicInput, 'pluginField')
                    if (dynamicField?.optionsDependsOn === changedPath) {
                        dynamicInput.data(
                            'pluginDynamicValue',
                            dynamicInput.val() ||
                                pluginData(
                                    dynamicInput,
                                    'pluginDynamicValue'
                                ) ||
                                ''
                        )
                        loadDynamicPluginSelect(
                            section,
                            dynamicInput,
                            syncPluginsInput
                        )
                    }
                })

            syncPluginsInput()
        }
    )

    pluginOverview.on(
        'click',
        '.nrchkb-plugin-overview-edit',
        function (event) {
            event.preventDefault()
            event.stopPropagation()

            const slot = $(this).attr('data-slot')
            if (isSlot(slot)) {
                const configNodeId =
                    $(this).attr('data-config-id') || getPluginSlotValue(slot)
                if (RED.editor && RED.editor.editConfig) {
                    RED.editor.editConfig(
                        slot,
                        'homekit-plugin-instance',
                        configNodeId || '_ADD_',
                        'node-input',
                        node
                    )
                    schedulePluginSectionsRefresh()
                }
                return
            }

            const targetId = $(this).attr('data-target')
            const section = targetId ? $('#' + targetId) : $()

            if (!section.length) {
                return
            }

            section.prop('open', true)

            scrollEditorSectionIntoView(section[0])
        }
    )

    pluginOverview.on(
        'click',
        '.nrchkb-plugin-overview-remove',
        function (event) {
            event.preventDefault()
            event.stopPropagation()

            const targetId = $(this).attr('data-target')
            removeEntry(
                $(this).attr('data-slot'),
                targetId ? $('#' + targetId) : $()
            )
        }
    )
    $('#node-input-add-plugin').on('click', function (event) {
        event.preventDefault()
        event.stopPropagation()
        openAddPluginDialog()
    })

    pluginSlotNames.forEach(function (slot) {
        $('#node-input-' + slot).on('change', function () {
            node[slot] = getPluginSlotValue(slot)
            renderPluginSections()
        })
    })

    const pluginsDetailsElement = document.getElementById(
        'plugins-configuration'
    ) as HTMLDetailsElement | null
    const pluginsSummaryElement =
        pluginsDetailsElement && pluginsDetailsElement.querySelector('summary')
    const updatePluginsExpandedState = function () {
        if (pluginsSummaryElement) {
            pluginsSummaryElement.setAttribute(
                'aria-expanded',
                pluginsDetailsElement.open ? 'true' : 'false'
            )
        }
    }

    if (pluginsSummaryElement) {
        pluginsSummaryElement.setAttribute(
            'aria-controls',
            'node-input-plugin-overview'
        )
        updatePluginsExpandedState()
    }
    if (pluginsDetailsElement) {
        pluginsDetailsElement.addEventListener(
            'toggle',
            updatePluginsExpandedState
        )
    }
}
