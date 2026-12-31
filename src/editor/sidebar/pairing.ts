import { pairingCards } from './cards'
import {
    fetchHostState,
    getPairingHostNodes,
    type PairingState,
} from './pairing-client'
import { pairingRefresh } from './pairing-refresh'
import { pairingRenderer, text } from './pairing-renderer'

type RefreshOptions = { show?: boolean }

export function createPairing(getCategories: () => Record<string, string>) {
    const {
        renderHostEditor,
        sidebarCardSignature,
        createSidebarCard,
        renderSidebarCardContent,
        isPairingAvailable,
    } = pairingRenderer(getCategories)
    const settingsStorageKey = 'nrchkb.pairingQR.settings'
    let initialized = false
    let refreshTimer: number
    let refreshRequestTimer: number
    let sidebarContent: JQuery
    let sidebarList: JQuery
    let sidebarStatus: JQuery
    let settings = {
        autoShowWhenPairingAvailable: true,
    }
    const prefersReducedMotion = function () {
        return (
            window.matchMedia &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
        )
    }
    const slideDownElement = function (element: JQuery, duration: number) {
        if (prefersReducedMotion()) {
            element.stop(true, true).show()
            return
        }

        element.stop(true, true).slideDown(duration)
    }
    const slideUpElement = function (
        element: JQuery,
        duration: number,
        onComplete?: () => void
    ) {
        if (prefersReducedMotion()) {
            element.stop(true, true).hide()
            if (onComplete) {
                onComplete()
            }
            return
        }

        element.stop(true, true).slideUp(duration, () => onComplete?.())
    }
    const loadSettings = function () {
        try {
            const storedSettings = JSON.parse(
                localStorage.getItem(settingsStorageKey) || '{}'
            )
            settings = {
                ...settings,
                ...storedSettings,
                autoShowWhenPairingAvailable:
                    storedSettings.autoShowWhenPairingAvailable !== false,
            }
        } catch (_error) {
            settings.autoShowWhenPairingAvailable = true
        }
    }

    const saveSettings = function () {
        try {
            localStorage.setItem(settingsStorageKey, JSON.stringify(settings))
        } catch (_error) {}
    }

    const { findSidebarCard, removeSidebarCard } = pairingCards(
        () => sidebarList,
        slideUpElement
    )

    const updateEmptySidebarState = function () {
        if (sidebarList.children('.nrchkb-sidebar-pairing-card').length === 0) {
            sidebarStatus.text(text('qr.noUnpaired', 'Nothing to be paired.'))
        }
    }

    const refreshHosts = pairingRefresh<
        EditorNode,
        PairingState,
        RefreshOptions
    >(
        (host) => fetchHostState(host.id),
        (results, options = {}) => {
            const available = results.filter(function (result) {
                return isPairingAvailable(result.hostState)
            })
            const availableIds = new Set(
                available.map(({ hostNode }) => hostNode.id)
            )
            sidebarList
                .children('.nrchkb-sidebar-pairing-card')
                .each(function () {
                    const card = $(this)
                    const hostId = card.attr('data-host-id')

                    if (!hostId || !availableIds.has(hostId)) {
                        removeSidebarCard(card, updateEmptySidebarState)
                    }
                })

            if (available.length === 0) {
                updateEmptySidebarState()
            } else {
                sidebarStatus.text('')
                available.forEach(function (result) {
                    const signature = sidebarCardSignature(
                        result.hostNode,
                        result.hostState
                    )
                    const card = findSidebarCard(result.hostNode.id)

                    if (card.length > 0) {
                        if (card.attr('data-signature') !== signature) {
                            renderSidebarCardContent(
                                card,
                                result.hostNode,
                                result.hostState
                            )
                            card.attr('data-signature', signature)
                        }
                        return
                    }

                    const newCard = createSidebarCard(
                        result.hostNode,
                        result.hostState
                    )
                        .attr('data-signature', signature)
                        .hide()
                    sidebarList.append(newCard)
                    slideDownElement(newCard, 180)
                })
            }

            if (
                options.show &&
                available.length > 0 &&
                settings.autoShowWhenPairingAvailable &&
                RED.sidebar
            ) {
                RED.sidebar.show('nrchkb')
            }
        }
    )
    const refreshSidebar = (options: RefreshOptions = {}) => {
        if (!sidebarList || !sidebarStatus) return Promise.resolve()
        return refreshHosts(getPairingHostNodes(), options)
    }

    const requestRefreshSidebar = function (
        delay: number,
        options?: RefreshOptions
    ) {
        clearTimeout(refreshRequestTimer)
        refreshRequestTimer = setTimeout(function () {
            refreshSidebar(options)
        }, delay)
    }

    const registerSidebar = function () {
        sidebarContent = $('<div/>', {
            class: 'nrchkb-editor nrchkb-sidebar-pairing',
        })
        if (
            RED.NRCHKBTelemetry &&
            typeof RED.NRCHKBTelemetry.mount === 'function'
        ) {
            RED.NRCHKBTelemetry.mount(sidebarContent)
        }
        const section = $('<details/>', {
            class: 'nrchkb-section',
            open: true,
        }).appendTo(sidebarContent)
        $('<summary/>')
            .append($('<i/>', { class: 'fa fa-qrcode' }))
            .append(' ')
            .append(
                $('<span/>', {
                    text: text('qr.sectionTitle', 'Pairing QR Code'),
                })
            )
            .appendTo(section)
        const sectionBody = $('<div/>', {
            class: 'nrchkb-section-body',
        }).appendTo(section)
        const autoShowLabel = $('<label/>', {
            class: 'nrchkb-checkbox-label nrchkb-sidebar-setting nrchkb-sidebar-pairing-control',
        }).appendTo(sectionBody)
        $('<input/>', {
            checked: settings.autoShowWhenPairingAvailable,
            type: 'checkbox',
        })
            .on('change', function () {
                settings.autoShowWhenPairingAvailable = $(this).is(':checked')
                saveSettings()
            })
            .appendTo(autoShowLabel)
        $('<span/>')
            .append($('<i/>', { class: 'fa fa-eye' }))
            .append(' ')
            .append(
                text(
                    'qr.autoShowWhenPairingAvailable',
                    'Auto show if something needs pairing'
                )
            )
            .appendTo(autoShowLabel)
        sidebarStatus = $('<p/>', {
            class: 'nrchkb-sidebar-pairing-status',
            'aria-live': 'polite',
        }).appendTo(sectionBody)
        sidebarList = $('<div/>', {
            class: 'nrchkb-sidebar-pairing-list',
            role: 'list',
        }).appendTo(sectionBody)

        const toolbar = $('<div/>', { class: 'nrchkb-sidebar-toolbar' })
        $('<button/>', {
            class: 'red-ui-button red-ui-button-small',
            'aria-label': text('qr.refresh', 'Refresh'),
            title: text('qr.refresh', 'Refresh'),
            type: 'button',
        })
            .append($('<i/>', { class: 'fa fa-refresh' }))
            .on('click', function () {
                refreshSidebar()
            })
            .appendTo(toolbar)

        RED.sidebar.addTab({
            action: 'nrchkb:show-pairing-tab',
            content: sidebarContent,
            enableOnEdit: true,
            iconClass: 'fa fa-nrchkb',
            id: 'nrchkb',
            label: 'NRCHKB',
            name: 'NRCHKB',
            pinned: true,
            toolbar,
        })

        RED.actions.add('nrchkb:show-pairing-tab', function () {
            RED.sidebar.show('nrchkb')
            refreshSidebar()
        })
    }

    const init = function () {
        if (initialized) {
            return
        }

        initialized = true

        loadSettings()
        registerSidebar()

        if (RED.events) {
            RED.events.on('deploy', function () {
                requestRefreshSidebar(1500, { show: true })
            })

            ;[
                'flows:loaded',
                'nodes:add',
                'nodes:change',
                'nodes:remove',
            ].forEach(function (eventName) {
                RED.events.on(eventName, function () {
                    requestRefreshSidebar(250)
                })
            })
        }

        refreshTimer = setInterval(refreshSidebar, 10000)
        window.addEventListener('beforeunload', function () {
            clearInterval(refreshTimer)
            clearTimeout(refreshRequestTimer)
        })
        setTimeout(function () {
            refreshSidebar({ show: true })
        }, 1000)
    }

    return {
        init,
        refreshSidebar,
        renderBridgeEditor: renderHostEditor,
        renderHostEditor,
    }
}
