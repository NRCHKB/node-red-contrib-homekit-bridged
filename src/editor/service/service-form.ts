import { saveOutputs } from './outputs'
import { mountPlugins } from './plugin-editor'
import type { ServiceNode } from './types'

export function prepareService(this: ServiceNode) {
    // Plugin rendering and change handlers run even when the editor is cancelled.
    const node = { ...this, plugins: structuredClone(this.plugins) }
    appendNRCHKBLogLevelRow(
        '#node-input-logLevel-container',
        'node-input-logLevel',
        node.logLevel
    )

    const isParentToggle = $('#node-config-input-isParent')
    const cameraPluginId =
        'node-red-contrib-homekit-bridged:homebridge-camera-ffmpeg'
    const prefersReducedMotion = function () {
        return (
            window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
        )
    }
    const showEditorSection = function (section: JQuery) {
        if (prefersReducedMotion()) {
            section.stop(true, true).show()
            return
        }

        section.stop(true, true).fadeIn('fast')
    }
    const hideEditorSection = function (section: JQuery) {
        if (prefersReducedMotion()) {
            section.stop(true, true).hide()
            return
        }

        section.stop(true, true).fadeOut('fast')
    }
    const scrollEditorSectionIntoView = function (element: HTMLElement) {
        if (!element || !element.scrollIntoView) {
            return
        }

        element.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'start',
        })
    }

    if (node.isParent === false) {
        isParentToggle.val('false')
    } else {
        isParentToggle.val('true')
    }

    const isLinkedDiv = $('#isLinked')
    const isParentDiv = $('#isParent')

    const selectHostType = $('#node-config-input-hostType')

    isParentToggle
        .change(function () {
            if (isParentToggle.val() === 'true') {
                hideEditorSection(isLinkedDiv)
                showEditorSection(isParentDiv)
            } else {
                hideEditorSection(isParentDiv)
                showEditorSection(isLinkedDiv)
                selectHostType.val('_ADD_')
            }
        })
        .change()

    if (node.hostType) {
        selectHostType.val(node.hostType)
    } else {
        // Make sure that host type is selected when upgrading nrchkb
        selectHostType.val(0)
    }

    const isOnBridgeDiv = $('#isOnBridge')
    const isBridgeInSubflow = $('#isBridgeInSubflow')
    const isAccessoryDiv = $('#isAccessory')

    const inSubflow = !!RED.nodes.subflow(node.z)

    selectHostType
        .change(function () {
            if (String(selectHostType.val()) === '0') {
                isAccessoryDiv.hide()
                isOnBridgeDiv.show()

                if (inSubflow) {
                    isBridgeInSubflow.show()
                } else {
                    isBridgeInSubflow.hide()
                }

                $('#node-input-accessoryId').val('_ADD_')
            } else {
                isOnBridgeDiv.hide()
                isAccessoryDiv.show()
                $('#node-input-bridge').val('_ADD_')
            }
        })
        .change()

    const selectServiceName = $('#node-input-serviceName')

    const {
        ensureCameraPluginEntry,
        setPluginEntries,
        readPluginsFromList,
        syncPluginsInput,
    } = mountPlugins(
        node,
        selectServiceName,
        cameraPluginId,
        scrollEditorSectionIntoView
    )

    Object.keys(serviceTypes)
        .sort()
        .forEach(function (key) {
            if (serviceTypes[key].nrchkbHiddenInService2) {
                return
            }

            const serviceOption = $('<option></option>')

            serviceOption.val(key).text(key)

            if (serviceTypes[key].nrchkbDisabledText !== undefined) {
                serviceOption.text(serviceTypes[key].nrchkbDisabledText)
                serviceOption.attr('disabled', 'disabled')
            }

            selectServiceName.append(serviceOption)
        })

    const adaptiveLightningConfiguration = $(
        '#adaptive-lightning-configuration'
    )
    const selectOutputMode = $('#node-input-outputMode')

    if (!node.outputMode) {
        selectOutputMode.val('events')
    }

    selectServiceName
        .find('option')
        .filter(function () {
            return $(this).val() === node.serviceName
        })
        .attr('selected', 'selected')

    selectServiceName
        .change(function () {
            if (selectServiceName.val() === 'Camera') {
                ensureCameraPluginEntry()
            } else {
                setPluginEntries(
                    readPluginsFromList().filter(function (entry) {
                        return (
                            entry.id !== cameraPluginId ||
                            entry.automatic === false ||
                            entry.modified
                        )
                    })
                )
            }

            syncPluginsInput()
        })
        .change()

    selectServiceName
        .change(function () {
            if (selectServiceName.val() === 'Lightbulb') {
                adaptiveLightningConfiguration.prop('open', true)
                showEditorSection(adaptiveLightningConfiguration)
            } else {
                hideEditorSection(adaptiveLightningConfiguration)
            }
        })
        .change()

    nrchkbMountValues($('#node-input-characteristicProperties'))

    const selectParentService = $('#node-input-parentService')

    const candidateNodes = [
        ...RED.nodes.filterNodes({
            type: 'homekit-service',
        }),
        ...RED.nodes.filterNodes({
            type: 'homekit-service2',
        }),
    ]

    const parentServiceOptions: { text: string; element: JQuery }[] = []

    candidateNodes.forEach(function (n) {
        if (!n.name || n.name.length < 1 || !n.isParent) {
            return
        }

        if (n.id === node.id) {
            return
        }

        if (inSubflow) {
            if (n.z !== node.z) {
                return
            }
        } else {
            if (!!RED.nodes.subflow(n.z)) {
                return
            }
        }

        let sublabel
        let tab = RED.nodes.workspace(n.z)
        if (tab) {
            sublabel = tab.label || tab.id
        } else {
            sublabel = 'subflow : ' + (RED.nodes.subflow(n.z)?.name ?? n.z)
        }

        const value = n.id
        const text = n.name + ' (' + sublabel + ')'
        const hostType = n.hostType

        parentServiceOptions.push({
            text,
            element: $('<option></option>')
                .val(value)
                .text(text)
                .attr('hostType', String(hostType ?? 0)),
        })
    })

    sortSelectOptionsByLabel(selectParentService, parentServiceOptions)

    selectParentService
        .find('option')
        .filter(function () {
            return $(this).val() === node.parentService
        })
        .attr('selected', 'selected')

    selectParentService.change()

    candidateNodes.forEach(function (n) {
        if (n.id === node.id) {
            return
        }

        if (String(n.hostType) === '0') {
            return
        }

        if (n.accessoryId) {
            if (n.accessoryId === node.accessoryId) {
                // Same accessory cannot be used twice!
                $('#node-input-accessoryId').val('_ADD_')
            }

            const accessoryOption = $(
                "#node-input-accessoryId option[value='" + n.accessoryId + "']"
            )
            accessoryOption.attr('disabled', 'disabled')
            accessoryOption.text(
                accessoryOption.text() +
                    ' ' +
                    nrchkbText('service.alreadyUsedBy', 'already used by') +
                    ' ' +
                    n.name
            )
        }
    })

    isBridgeInSubflow.find('#bridgeInSubflowNotice').on('click', function () {
        $('<div>')
            .css({ maxHeight: '80%' })
            .html(
                '<ul>' +
                    '<li>' +
                    nrchkbText(
                        'service.bridgeInFlowNotice',
                        'If a Bridge is created within the Flow, then each Service node in a Subflow will be added to the existing (single) Bridge.'
                    ) +
                    '</li>' +
                    '<li>' +
                    nrchkbText(
                        'service.bridgeInSubflowNotice',
                        'If a Bridge is created within the Subflow, a new Bridge will be created for each Subflow instance.'
                    ) +
                    '</li>' +
                    '<li>' +
                    nrchkbText(
                        'service.standaloneInSubflowNotice',
                        'If a Standalone Accessory is being used, it is recommended to set it up completely within the Subflow editor. This will add a new Standalone Accessory for each Subflow instance in your Flow.'
                    ) +
                    '</li>' +
                    '<li>' +
                    nrchkbText('service.visitWikiPrefix', 'Visit our') +
                    ' <b><a href="https://nrchkb.github.io/wiki/introduction/service-node/#bridge">wiki</a></b> ' +
                    nrchkbText(
                        'service.visitWikiSuffix',
                        'for more information.'
                    ) +
                    '</li>' +
                    '</ul>'
            )
            .dialog({
                draggable: true,
                modal: true,
                resizable: false,
                width: 'auto',
                title: nrchkbText(
                    'service.importantNotice',
                    'Important Notice'
                ),
                minHeight: 75,
                buttons: {
                    [nrchkbText('common.close', 'Close')]: function () {
                        $(this).dialog('destroy')
                    },
                },
            })
    })
}
export function saveService(this: ServiceNode) {
    const node = this

    node.isParent = $('#node-config-input-isParent').val() === 'true'
    let hostType = $('#node-config-input-hostType').val()?.toString()

    if (!node.isParent) {
        const selectedParentService = $(
            '#node-input-parentService option:selected'
        )
        node.parentService = selectedParentService.val()?.toString()
        hostType = selectedParentService.attr('hostType')
        node.bridge = ''
        node.accessoryId = ''
        $('#node-input-bridge').val('')
        $('#node-input-accessoryId').val('')
    } else if (hostType === '0') {
        node.accessoryId = ''
        node.parentService = ''
        $('#node-input-accessoryId').val('')
        $('#node-input-parentService').val('')
    } else if (hostType === '1') {
        node.bridge = ''
        node.parentService = ''
        $('#node-input-bridge').val('')
        $('#node-input-parentService').val('')
    }

    // Older bridged services omit hostType. The runtime defaults it to 0.
    if (hostType != null && String(node.hostType ?? 0) !== String(hostType)) {
        node.hostType = hostType
    }

    saveOutputs(node)
}
