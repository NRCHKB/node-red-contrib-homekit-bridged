import type { Accessory, Characteristic } from '@homebridge/hap-nodejs'
import { Storage } from '../lib/Storage'
import type HAPService2NodeType from '../lib/types/HAPService2NodeType'
import { executeCommands } from './commands'
import type { PluginHooks, PluginRuntime } from './registry/types'

type Instance = {
    id: string
    accessory: Accessory
    hooks: PluginHooks
    active: Set<AbortController>
    error: (message: string) => void
}
const owners = new WeakMap<object, Instance[]>()
const accessories = new WeakMap<Accessory, Set<Instance>>()

export function pluginRuntime(
    node: HAPService2NodeType,
    accessory: Accessory,
    id: string
): PluginRuntime {
    const error = (message: string) => node.error(message)
    return {
        storagePath: () => Storage.storagePath(),
        warn: (message) => node.warn(message),
        error,
        get closing() {
            return node.nrchkbClosing
        },
        register(hooks) {
            if (node.nrchkbClosing) throw Error('Plugin host is closing')
            const instances = owners.get(node) ?? []
            if (instances.some((i) => i.id === id))
                throw Error('Duplicate plugin instance: ' + id)
            const instance = {
                id,
                accessory,
                hooks,
                error,
                active: new Set<AbortController>(),
            }
            instances.push(instance)
            owners.set(node, instances)
            const group = accessories.get(accessory) ?? new Set<Instance>()
            group.add(instance)
            accessories.set(accessory, group)
        },
    }
}

export function notifyPlugins(
    accessory: Accessory,
    unavailable?: Characteristic
) {
    const group = accessories.get(accessory)
    if (!group) return
    for (const { hooks, error } of group) {
        try {
            if (unavailable) hooks.unavailable?.(unavailable)
            else hooks.servicesChanged?.()
        } catch (e) {
            error(String(e))
        }
    }
}

export function pluginInput(
    node: HAPService2NodeType,
    plugins: unknown,
    applyPayload?: () => Promise<void>
) {
    const instances = owners.get(node)
    return executeCommands(
        plugins,
        (id) => {
            const instance = instances?.find((i) => i.id === id)
            if (instance?.hooks.input)
                return { input: instance.hooks.input, active: instance.active }
            return undefined
        },
        () => node.nrchkbClosing || owners.get(node) !== instances,
        applyPayload
    )
}

export async function pluginCommand(
    node: object,
    id: string,
    command: unknown
) {
    const hooks = owners.get(node)?.find((i) => i.id === id)?.hooks
    if (!hooks?.admin) throw Error('Deploy the plugin first')
    return hooks.admin(command)
}

export function detachPlugins(node: object, removed: boolean) {
    const instances = owners.get(node)
    if (!instances) return
    owners.delete(node)
    for (const i of instances) {
        accessories.get(i.accessory)?.delete(i)
        for (const controller of i.active)
            controller.abort(Error('Plugin host is closing'))
    }
    return Promise.all(
        instances.reverse().map(async ({ hooks, error }) => {
            try {
                await hooks.detach?.(removed)
            } catch (e) {
                error(String(e))
            }
        })
    )
}
