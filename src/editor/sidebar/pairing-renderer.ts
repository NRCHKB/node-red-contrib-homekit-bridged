import {
    fetchHostState,
    getReferencingNodes,
    type PairingState,
} from './pairing-client'
export const text = function (key: string, fallback: string) {
    return nrchkbText(key, fallback, 'nrchkb')
}
export function pairingRenderer(getCategories: () => Record<string, string>) {
    const formatPinCode = function (
        formattedPinCode: PairingState['formattedPinCode']
    ) {
        return formattedPinCode
            ? formattedPinCode.top + ' ' + formattedPinCode.bottom
            : ''
    }

    const createPairingSetupCard = function (bridgeState: PairingState) {
        const setupCard = $('<div/>', { class: 'nrchkb-pairing-setup-card' })
        $('<img/>', {
            alt: text('qr.imageAlt', 'HomeKit pairing QR code'),
            class: 'nrchkb-pairing-qr',
            src: bridgeState.qrCodeDataUrl,
        }).appendTo(setupCard)
        return setupCard
    }

    const isPairingAvailable = function (bridgeState: PairingState) {
        return (
            !!bridgeState &&
            bridgeState.published &&
            !bridgeState.paired &&
            !!bridgeState.qrCodeDataUrl
        )
    }

    const nodeDisplayName = function (node: EditorNode) {
        return (
            node.name ||
            node.serviceName ||
            node.id ||
            text('qr.unknownAccessory', 'Accessory')
        )
    }

    const serviceTypeName = function (node: EditorNode | undefined): string {
        if (!node) {
            return ''
        }

        if (node.type === 'homekit-status' && node.serviceNodeId) {
            return serviceTypeName(RED.nodes.node(node.serviceNodeId))
        }

        return node.serviceName || node.service || node.type || ''
    }

    const hostCategoryName = function (hostNode: EditorNode) {
        if (!hostNode || hostNode.type !== 'homekit-standalone') {
            return ''
        }

        return (
            getCategories()[hostNode.accessoryCategory ?? ''] ||
            hostNode.accessoryCategory ||
            ''
        )
    }

    const hostTypeName = function (hostNode: EditorNode) {
        return hostNode && hostNode.type === 'homekit-standalone'
            ? 'Standalone accessory'
            : 'Bridge'
    }

    const appendMeta = function (
        container: JQuery,
        items: { label: string; value: string }[]
    ) {
        const meta = $('<dl/>', { class: 'nrchkb-sidebar-meta' }).appendTo(
            container
        )
        items.forEach(function (item) {
            if (!item.value) {
                return
            }
            $('<dt/>', { text: item.label }).appendTo(meta)
            $('<dd/>', { text: item.value }).appendTo(meta)
        })
        return meta
    }

    const renderAccessoryListItem = function (list: JQuery, node: EditorNode) {
        const item = $('<li/>').appendTo(list)
        $('<span/>', {
            class: 'nrchkb-sidebar-accessory-name',
            text: nodeDisplayName(node),
        }).appendTo(item)
        $('<span/>', {
            class: 'nrchkb-sidebar-accessory-meta',
            text: 'id: ' + node.id + ', service: ' + serviceTypeName(node),
        }).appendTo(item)
    }

    const renderSidebarCardContent = function (
        card: JQuery,
        hostNode: EditorNode,
        hostState: PairingState
    ) {
        card.empty()
        $('<h3/>', {
            text:
                hostState.bridgeName ||
                hostNode.name ||
                hostNode.bridgeName ||
                hostNode.id,
        }).appendTo(card)
        appendMeta(card, [
            { label: 'Type', value: hostTypeName(hostNode) },
            { label: 'ID', value: hostNode.id },
            { label: 'Category', value: hostCategoryName(hostNode) },
        ])
        createPairingSetupCard(hostState).appendTo(card)

        const accessories = getReferencingNodes(hostNode.id)
        const accessorySection = $('<div/>', {
            class: 'nrchkb-sidebar-accessories',
        }).appendTo(card)
        $('<p/>', {
            class: 'nrchkb-sidebar-accessories-title',
            text: text('qr.accessories', 'Accessories'),
        }).appendTo(accessorySection)

        if (accessories.length === 0) {
            $('<p/>', {
                class: 'nrchkb-pairing-message',
                text: text(
                    'qr.noAccessories',
                    'No flow nodes reference this pairing host.'
                ),
            }).appendTo(accessorySection)
        } else {
            const list = $('<ul/>').appendTo(accessorySection)
            accessories.forEach(function (node) {
                renderAccessoryListItem(list, node)
            })
        }
    }

    const createSidebarCard = function (
        hostNode: EditorNode,
        hostState: PairingState
    ) {
        const card = $('<div/>', {
            class: 'nrchkb-sidebar-pairing-card',
            'data-host-id': hostNode.id,
            role: 'listitem',
        })
        renderSidebarCardContent(card, hostNode, hostState)
        return card
    }

    const sidebarCardSignature = function (
        hostNode: EditorNode,
        hostState: PairingState
    ) {
        return JSON.stringify({
            accessories: getReferencingNodes(hostNode.id).map(function (node) {
                return {
                    id: node.id,
                    name: nodeDisplayName(node),
                    serviceType: serviceTypeName(node),
                }
            }),
            category: hostCategoryName(hostNode),
            hostId: hostNode.id,
            hostName:
                hostState.bridgeName ||
                hostNode.name ||
                hostNode.bridgeName ||
                hostNode.id,
            hostType: hostTypeName(hostNode),
            qrCodeDataUrl: hostState.qrCodeDataUrl,
        })
    }

    const renderHostEditor = function (hostId: string, selector: string) {
        const container = $(selector)
        container.empty().append(
            $('<p/>', {
                class: 'nrchkb-pairing-message',
                text: text('qr.loading', 'Loading pairing state...'),
            })
        )

        fetchHostState(hostId).then(function (hostState) {
            container.empty()

            if (
                !hostState ||
                hostState.status === 'missing' ||
                !hostState.published
            ) {
                container.append(
                    $('<p/>', {
                        class: 'nrchkb-pairing-message',
                        text: text(
                            'qr.deployFirst',
                            'Deploy this bridge or accessory to generate a pairing QR code.'
                        ),
                    })
                )
                return
            }

            if (hostState.paired) {
                container.append(
                    $('<p/>', {
                        class: 'nrchkb-pairing-message',
                        text: text(
                            'qr.alreadyPaired',
                            'This bridge or accessory is already paired.'
                        ),
                    })
                )
                return
            }

            const card = $('<div/>', { class: 'nrchkb-pairing-card' })
            createPairingSetupCard(hostState).appendTo(card)
            const details = $('<div/>', {
                class: 'nrchkb-pairing-details',
            }).appendTo(card)
            $('<p/>', {
                class: 'nrchkb-pairing-state',
                text: text('qr.ready', 'Ready to pair'),
            }).appendTo(details)
            $('<span/>', {
                class: 'nrchkb-pairing-code',
                text: formatPinCode(hostState.formattedPinCode),
            }).appendTo(details)
            $('<span/>', {
                class: 'nrchkb-pairing-uri',
                text: hostState.setupUri,
            }).appendTo(details)
            container.append(card)
        })
    }

    return {
        renderHostEditor,
        sidebarCardSignature,
        createSidebarCard,
        renderSidebarCardContent,
        isPairingAvailable,
    }
}
