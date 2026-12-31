import { request } from '../request'
export type PairingState = {
    bridgeName?: string
    formattedPinCode?: { top: string; bottom: string }
    paired: boolean
    published: boolean
    qrCodeDataUrl?: string
    setupUri?: string
    status?: string
}
const resolveHostId = function (node: EditorNode | undefined): string {
    if (!node) {
        return ''
    }

    if (
        (node.type === 'homekit-service' || node.type === 'homekit-service2') &&
        node.bridge
    ) {
        return node.bridge
    }

    if (
        (node.type === 'homekit-service' || node.type === 'homekit-service2') &&
        node.accessoryId
    ) {
        return node.accessoryId
    }

    if (node.type === 'homekit-status' && node.serviceNodeId) {
        return resolveHostId(RED.nodes.node(node.serviceNodeId))
    }

    return ''
}

export const fetchHostState = function (hostId: string) {
    if (!hostId) {
        return Promise.resolve<PairingState>({
            paired: false,
            published: false,
            status: 'missing',
        })
    }

    return new Promise<PairingState>(function (resolve) {
        request<PairingState>({
            dataType: 'json',
            url: 'nrchkb/bridge/' + encodeURIComponent(hostId) + '/pairing',
        })
            .done(function (data) {
                resolve(data)
            })
            .fail(function (xhr) {
                const data = xhr.responseJSON || {
                    paired: false,
                    published: false,
                    status: xhr.status === 404 ? 'missing' : 'error',
                }
                resolve(data)
            })
    })
}

export const getPairingHostNodes = function () {
    const hosts: EditorNode[] = []
    const hostTypes: Record<string, boolean> = {
        'homekit-bridge': true,
        'homekit-standalone': true,
    }

    if (typeof RED.nodes.eachConfig === 'function') {
        RED.nodes.eachConfig(function (node) {
            if (node && hostTypes[node.type]) {
                hosts.push(node)
            }
        })
    }

    if (hosts.length === 0) {
        return [
            ...RED.nodes.filterNodes({ type: 'homekit-bridge' }),
            ...RED.nodes.filterNodes({ type: 'homekit-standalone' }),
        ]
    }

    return hosts
}

const getCandidateNodes = function () {
    return [
        ...RED.nodes.filterNodes({ type: 'homekit-service' }),
        ...RED.nodes.filterNodes({ type: 'homekit-service2' }),
        ...RED.nodes.filterNodes({ type: 'homekit-status' }),
    ]
}

export const getReferencingNodes = function (hostId: string) {
    return getCandidateNodes().filter(function (node) {
        return resolveHostId(node) === hostId
    })
}
