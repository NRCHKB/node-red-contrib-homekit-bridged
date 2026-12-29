import { Characteristic, type SerializedService } from '@homebridge/hap-nodejs'

export type Definition = {
    generation?: number
    saved?: import('./ValueStore').Snapshot
    config: Record<string, any> & { id: string; type: string }
    credentials?: Record<string, unknown>
    alias?: string
    flow?: { TYPE: string; path: string }
    setupConfig?: Record<string, any>
}
export type CustomDefinition = {
    key: string
    name: string
    UUID: string
    props: Record<string, any>
}
export type ServiceState = {
    id: string
    accessoryId: string
    accessoryName: string
    service: SerializedService
    reachable?: boolean
    setupConfig?: Record<string, any>
}
export type Bootstrap = {
    host: Definition
    services: Definition[]
    dependencies: Definition[]
    userDir: string
    logLevel: string
    custom: CustomDefinition[]
    pluginModules: string[]
    restored: ServiceState[]
}
export type Envelope = { kind: string; requestId?: number; [key: string]: any }

// API-created custom constructors are non-enumerable. Send data, never code or
// constructor functions, across the process boundary.
export function customDefinitions(): CustomDefinition[] {
    return Object.getOwnPropertyNames(Characteristic).flatMap((key) => {
        const descriptor = Object.getOwnPropertyDescriptor(Characteristic, key)
        const constructor = descriptor?.value
        if (
            descriptor?.enumerable ||
            typeof constructor !== 'function' ||
            !constructor.UUID ||
            !(constructor.prototype instanceof Characteristic)
        )
            return []
        const instance = new constructor()
        return [
            {
                key,
                name: instance.displayName,
                UUID: instance.UUID,
                props: instance.props,
            },
        ]
    })
}

const customKeys = new Set<string>()
export function installCustomDefinitions(definitions: CustomDefinition[]) {
    const next = new Set(definitions.map((definition) => definition.key))
    for (const key of customKeys) {
        if (!next.has(key)) delete (Characteristic as any)[key]
    }
    customKeys.clear()
    for (const { key, name, UUID, props } of definitions) {
        class CustomCharacteristic extends Characteristic {
            static readonly UUID = UUID
            constructor() {
                super(name, UUID, props as any)
                this.value = this.getDefaultValue()
            }
        }
        Object.defineProperty(CustomCharacteristic, 'name', {
            value: key,
            configurable: true,
        })
        Object.defineProperty(Characteristic, key, {
            value: CustomCharacteristic,
            configurable: true,
        })
        customKeys.add(key)
    }
}
