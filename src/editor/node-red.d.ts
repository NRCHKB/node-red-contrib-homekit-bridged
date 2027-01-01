// Browser globals exposed by the Node-RED editor and the NRCHKB config node.
interface EditorNode {
    id: string
    z: string
    isParent?: boolean
    hostType?: number | string
    type: string
    name?: string
    bridge?: string
    bridgeName?: string
    accessoryId?: string
    accessoryCategory?: string
    serviceName?: string
    service?: string
    serviceNodeId?: string
    pluginId?: string
    pluginConfig?: string
}
interface JQuery {
    accordion(options: {
        collapsible: boolean
        active: false | number
        heightStyle: string
    }): this
    accordion(command: 'option', key: 'active', active: false): this
    slider(options: {
        range: boolean
        min: number
        max: number
        values?: number[]
        slide: (event: unknown, ui: { values: number[] }) => void
    }): this
    slider(command: 'values', index: number): number
    editableList(options: {
        addItem: typeof import('./config/custom-fields').renderCharacteristic
        sortable: boolean
        removable: boolean
    }): this
    editableList(command: 'height', height: number): this
    editableList(command: 'items'): JQuery
    editableList(
        command: 'addItem',
        item: import('./config/custom-fields').CustomCharacteristic
    ): this
    dialog(
        options:
            | 'close'
            | 'destroy'
            | {
                  draggable?: boolean
                  minHeight?: number
                  modal: boolean
                  resizable: boolean
                  width: number | string
                  title: string
                  close?: () => void
                  buttons: Record<string, (this: HTMLElement) => void>
              }
    ): this
}
declare function nrchkbText(
    key: string,
    fallback: string,
    namespace?: string
): string

interface Window {
    NRCHKBPluginInstanceDraft?: { pluginId: string; pluginConfig: unknown }
    NRCHKBTelemetry?: ReturnType<
        typeof import('./sidebar/telemetry').createTelemetry
    >
    NRCHKBPairingQR?: ReturnType<
        typeof import('./sidebar/pairing').createPairing
    >
}

declare const RED: Pick<Window, 'NRCHKBTelemetry' | 'NRCHKBPairingQR'> & {
    nodes: {
        workspace(id: string): { id: string; label?: string } | undefined
        subflow(id: string): { name: string } | undefined
        node(id: string): EditorNode | undefined
        eachNode(visitor: (node: EditorNode) => void): void
        eachConfig(visitor: (node: EditorNode) => void): void
        filterNodes(filter: { type: string }): EditorNode[]
    }
    notify(message: string, level: string): void
    sidebar: { show(id: string): void; addTab(options: object): void }
    actions: {
        add(name: string, handler: () => void): void
        invoke(name: string, options: object): void
        list(): { id: string }[]
    }
    user: { hasPermission(permission: string): boolean }
    userSettings: { show(tab: string): void }
    events: {
        on(name: string, handler: () => void): void
        off(name: string, handler: () => void): void
    }
    comms: {
        subscribe(
            topic: string,
            handler: (topic: string, message: { revision: number }) => void
        ): void
    }
    editor: {
        prepareConfigNodeSelect(...args: unknown[]): void
        editConfig(...args: unknown[]): void
    }
}

declare const serviceTypes: Record<
    string,
    { nrchkbHiddenInService2?: boolean; nrchkbDisabledText?: string }
>
declare function appendNRCHKBLogLevelRow(
    selector: string,
    inputId: string,
    value?: string
): void
declare function sortSelectOptionsByLabel(
    select: JQuery,
    options: { text: string; element: JQuery }[]
): void
declare function nrchkbMountValues(element: JQuery): void

declare module '*.html?raw' {
    const html: string
    export default html
}
