import { type ChildProcess, type ForkOptions, fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { serialize } from 'node:v8'
import { Accessory, Service } from '@homebridge/hap-nodejs'
import type { NodeAPI } from 'node-red'
import { embeddedPlugins } from '../../plugins/embedded'
import { configFields, instanceConfig } from '../../plugins/references'
import { getPlugin, registerNodeRedPlugins } from '../../plugins/registry'
import { normalizePlugins } from '../../shared/PluginEntries'
import { getTelemetryService } from '../Telemetry'
import {
    activeEpoch,
    followRateConsent,
    recordFlowInput,
} from '../telemetry/MessageCounters'
import type HAPHostNodeType from '../types/HAPHostNodeType'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import { resolveLogLevel } from '../utils/LogUtils'
import { refreshHostPersistence } from './Persistence'
import {
    type Bootstrap,
    customDefinitions,
    type Definition,
    type Envelope,
    type ServiceState,
} from './protocol'
import { valueStore } from './ValueStore'

const MAX_BYTES = 1024 * 1024
const MAX_MESSAGES = 1000
const serviceTypes = new Set(['homekit-service', 'homekit-service2'])
export class ChildHost {
    private child?: ChildProcess
    private readonly exitedChildren = new WeakSet<ChildProcess>()
    private readonly services = new Map<
        string,
        { node: HAPServiceNodeType; definition: Definition }
    >()
    private readonly states = new Map<string, ServiceState>()
    private readonly pending = new Map<
        number,
        {
            resolve: (value: any) => void
            reject: (error: Error) => void
            timer: NodeJS.Timeout
        }
    >()
    private queue: Envelope[] = []
    private queueBytes = 0
    private sendingBytes = 0
    private generation = 0
    private sequence = 0
    private stopped = false
    private unsubscribeRate?: () => void
    private booted = false
    private bootServices = new Set<string>()
    private readonly bootNodes = new Map<string, HAPServiceNodeType>()
    private readonly removedDuringBoot = new Map<string, boolean>()
    private failures = 0
    private restartTimer?: NodeJS.Timeout
    private startTimer?: NodeJS.Immediate
    private startupTimer?: NodeJS.Timeout
    port?: number
    get pid() {
        return this.child?.pid
    }

    constructor(
        readonly hostNode: HAPHostNodeType,
        private readonly RED: NodeAPI
    ) {
        this.startTimer = setImmediate(() => this.start())
    }

    registerService(node: HAPServiceNodeType, config: Definition['config']) {
        const definition = this.definition(config, node)
        definition.generation = ++this.generation
        definition.saved = valueStore(
            this.RED,
            definition.config.characteristicProperties?.includes('restore')
        )?.get(node.id)
        this.services.set(node.id, { node, definition })
        node.hostNode = this.hostNode
        node.configured = false
        node.on(
            'input',
            (message: any, _send?: unknown, done?: (error?: Error) => void) => {
                try {
                    recordFlowInput?.()
                    this.input(node.id, message)
                    done?.()
                } catch (error) {
                    done?.(error as Error)
                    if (!done) node.error(String(error))
                }
            }
        )
        node.on('close', (removed: boolean, done: () => void) => {
            const store = valueStore(this.RED)
            if (removed) store?.remove(node.id)
            const complete = () =>
                store ? void store.flush().then(done) : done()
            this.services.delete(node.id)
            this.states.delete(node.id)
            node.nodeStatusUtils.cleanup()
            if (!this.stopped && this.booted) {
                this.rpc('remove', { id: node.id, removed }).then(
                    () => complete(),
                    (error) => {
                        node.warn(error.message)
                        complete()
                    }
                )
            } else {
                if (!this.stopped) this.removedDuringBoot.set(node.id, removed)
                complete()
            }
        })
        node.status({
            fill: 'blue',
            shape: 'ring',
            text: 'Starting child process',
        })
        if (this.booted) {
            this.addService(definition).catch((error) =>
                node.error(error.message)
            )
        }
    }

    private async addService(definition: Definition) {
        const dependencies = this.dependencies()
        return this.rpc('add', {
            definition,
            dependencies,
            pluginModules: this.pluginModules(dependencies),
        })
    }

    private definition(config: Definition['config'], node?: any): Definition {
        const copied = { ...config }
        if (copied.characteristicProperties && node) {
            copied.characteristicProperties =
                copied.characteristicProperties.replace(
                    /\$\{(.*?)}/g,
                    (_: string, name: string) =>
                        this.RED.util.evaluateNodeProperty(
                            name,
                            'env',
                            node,
                            {}
                        )
                )
        }
        return {
            config: copied,
            credentials: node?.credentials,
            alias: node?._alias,
            flow:
                node?._flow?.TYPE === 'subflow'
                    ? { TYPE: 'subflow', path: node._flow.path }
                    : undefined,
        }
    }

    private dependencies(): Definition[] {
        registerNodeRedPlugins(this.RED)
        const configs = new Map<string, any>()
        this.RED.nodes.eachNode((config: any) => configs.set(config.id, config))
        const resolved = new Map<string, Definition>()
        const resolve = (id: string, type: string) => {
            const config = configs.get(id)
            if (!config || config.type !== type)
                throw new Error(
                    'Child host cannot resolve config node ' +
                        id +
                        ' as ' +
                        type
                )
            if (resolved.has(id)) return
            const runtime: any = this.RED.nodes.getNode(id)
            const copy = { ...config }
            for (const key of Object.keys(copy)) {
                if (
                    runtime &&
                    Object.hasOwn(runtime, key) &&
                    typeof runtime[key] !== 'function'
                )
                    copy[key] = runtime[key]
            }
            resolved.set(id, this.definition(copy, runtime))
        }
        const references = (pluginId: string, config: unknown) => {
            if (!config || typeof config !== 'object') return
            for (const field of configFields(getPlugin(pluginId)?.metadata)) {
                const value = Reflect.get(config, field.path)
                if (typeof value === 'string' && value && field.configNodeType)
                    resolve(value, field.configNodeType)
            }
        }
        for (const {
            definition: { config },
        } of this.services.values()) {
            for (const [key, id] of Object.entries(config)) {
                if (!/^plugin[1-8]$/.test(key) || !id || typeof id !== 'string')
                    continue
                resolve(id, 'homekit-plugin-instance')
                const instance = resolved.get(id)?.config
                if (instance?.pluginId)
                    references(
                        instance.pluginId,
                        instanceConfig(
                            instance,
                            getPlugin(instance.pluginId)?.metadata
                        )
                    )
            }
            for (const entry of normalizePlugins(config.plugins))
                references(entry.id, entry.config)
        }
        return [...resolved.values()]
    }

    private pluginModules(dependencies: Definition[]): string[] {
        const userDir =
            this.RED.settings.userDir ?? path.join(os.homedir(), '.node-red')
        const plugins =
            (this.RED.plugins as any)?.getByType?.('nrchkb-homekit-plugin') ??
            []
        const neededPlugins = new Set<string>()
        for (const definition of [
            ...dependencies,
            ...[...this.services.values()].map((entry) => entry.definition),
        ]) {
            if (definition.config.pluginId)
                neededPlugins.add(definition.config.pluginId)
            for (const entry of normalizePlugins(definition.config.plugins))
                neededPlugins.add(entry.id)
        }
        const packages = new Set<string>(
            plugins
                .filter(
                    (plugin: any) =>
                        plugin.metadata &&
                        neededPlugins.has(plugin.metadata.id) &&
                        getPlugin(plugin.metadata.id) &&
                        !embeddedPlugins.some(
                            (p) => p.metadata.id === plugin.metadata.id
                        )
                )
                .map((plugin: any) => plugin.metadata.packageName)
        )
        packages.delete('node-red-contrib-homekit-bridged')
        return [...packages].flatMap((name) => {
            const packageRoot = plugins.find(
                (plugin: any) => plugin.metadata?.packageName === name
            )?.path
            const registeredManifest = packageRoot
                ? path.join(packageRoot, 'package.json')
                : undefined
            const manifestPath =
                registeredManifest && existsSync(registeredManifest)
                    ? registeredManifest
                    : require.resolve(`${name}/package.json`, {
                          paths: [userDir, process.cwd()],
                      })
            const manifest = require(manifestPath)

            const entries = new Set<string>(
                Object.values(manifest['node-red']?.plugins ?? {})
            )
            for (const id of neededPlugins) {
                const metadata = getPlugin(id)?.metadata
                if (metadata?.packageName !== name) continue
                for (const field of configFields(metadata)) {
                    if (
                        !field.configNodeModule ||
                        !dependencies.some(
                            (d) => d.config.type === field.configNodeType
                        )
                    )
                        continue
                    const entry =
                        manifest['node-red']?.nodes?.[field.configNodeModule]
                    if (typeof entry !== 'string')
                        throw Error(
                            'Missing config module ' +
                                field.configNodeModule +
                                ' in ' +
                                name
                        )
                    entries.add(entry)
                }
            }
            return [...entries].map((entry) =>
                path.resolve(path.dirname(manifestPath), entry)
            )
        })
    }

    private bootstrap(): Bootstrap {
        const userDir =
            this.RED.settings.userDir ?? path.join(os.homedir(), '.node-red')
        const dependencies = this.dependencies()
        return {
            host: this.definition({
                ...this.hostNode.config,
                firmwareRev: String(this.hostNode.config.firmwareRev),
                id: this.hostNode.id,
                type:
                    this.hostNode.hostType == 0
                        ? 'homekit-bridge'
                        : 'homekit-standalone',
                separateProcess: false,
            }),
            services: [...this.services.values()].map(
                ({ definition, node }) => {
                    definition.saved = valueStore(this.RED)?.get(node.id)
                    const setup = this.states.get(node.id)?.setupConfig
                    return setup
                        ? {
                              ...definition,
                              setupConfig: setup,
                              config: {
                                  ...definition.config,
                                  ...setup,
                                  waitForSetupMsg: false,
                                  id: node.id,
                                  type: node.type,
                              },
                          }
                        : definition
                }
            ),
            dependencies,
            userDir,
            logLevel: resolveLogLevel(),
            custom: customDefinitions(),
            pluginModules: this.pluginModules(dependencies),
            restored: [...this.states.values()],
        }
    }

    private start() {
        this.startTimer = undefined
        if (this.stopped) return
        let options: Bootstrap
        try {
            options = this.bootstrap()
            // Reject invalid configurations before creating a worker. Retrying
            // the same oversized or unserializable bootstrap cannot succeed.
            if (
                serialize({ kind: 'bootstrap', options }).byteLength > MAX_BYTES
            )
                throw new Error(
                    'Child host bootstrap exceeds the IPC buffer limit'
                )
        } catch (error) {
            this.hostNode.error(`Child host configuration failed: ${error}`)
            return
        }
        const forkOptions: ForkOptions & { windowsHide: boolean } = {
            serialization: 'advanced',
            windowsHide: true,
            execArgv: [],
            stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        }
        let child: ChildProcess
        try {
            child = fork(path.join(__dirname, 'worker.js'), [], forkOptions)
        } catch (error) {
            this.hostNode.error(`Child host startup failed: ${error}`)
            return
        }
        this.child = child
        this.bootServices = new Set(
            options.services.map((definition) => definition.config.id)
        )
        this.bootNodes.clear()
        this.removedDuringBoot.clear()
        for (const [id, entry] of this.services)
            this.bootNodes.set(id, entry.node)
        this.booted = false
        this.startupTimer = setTimeout(() => {
            if (!this.booted) {
                this.hostNode.error(
                    'Child host did not initialize within 30 seconds'
                )
                child.kill('SIGKILL')
            }
        }, 30000)
        child.on('message', (message: Envelope) => {
            if (this.child !== child) return
            try {
                this.onMessage(message)
            } catch (error) {
                this.hostNode.error(`Child host response failed: ${error}`)
                child.kill('SIGKILL')
            }
        })
        child.on('error', (error) =>
            this.hostNode.error(`Child host process failed: ${error.message}`)
        )
        child.on('close', () => {
            this.unsubscribeRate?.()
            this.exitedChildren.add(child)
            clearTimeout(this.startupTimer)
            this.booted = false
            this.hostNode.published = false
            this.port = undefined
            this.sendingBytes = 0
            for (const item of this.pending.values()) {
                clearTimeout(item.timer)
                item.reject(new Error('Child host exited'))
            }
            this.pending.clear()
            if (this.stopped) return
            for (const { node } of this.services.values()) {
                node.configured = false
                node.status({
                    fill: 'red',
                    shape: 'ring',
                    text: 'Child process restarting',
                })
            }
            this.hostNode.warn('Child host exited; restarting only this host')
            this.restartTimer = setTimeout(
                () => this.start(),
                Math.min(30000, 1000 * 2 ** Math.min(this.failures++, 5))
            )
        })
        try {
            this.send({ kind: 'bootstrap', options })
        } catch (error) {
            this.hostNode.error(`Child host startup failed: ${error}`)
            clearTimeout(this.startupTimer)
            child.kill('SIGKILL')
        }
    }

    private send(message: Envelope) {
        const child = this.child
        if (!child?.connected) throw new Error('Child host is disconnected')
        const bytes = serialize(message).byteLength
        if (this.sendingBytes + bytes > MAX_BYTES)
            throw new Error('Child host IPC buffer is full')
        this.sendingBytes += bytes
        try {
            child.send(message, (error: Error | null) => {
                if (this.child !== child) return
                this.sendingBytes = Math.max(0, this.sendingBytes - bytes)
                if (error && !this.stopped) {
                    this.hostNode.warn(
                        `Child host IPC delivery failed: ${error.message}`
                    )
                    if (message.kind === 'bootstrap') {
                        clearTimeout(this.startupTimer)
                        child.kill('SIGKILL')
                    }
                }
            })
        } catch (error) {
            this.sendingBytes -= bytes
            throw error
        }
    }

    input(id: string, message: unknown) {
        if (this.stopped) throw new Error('Child host is closing')
        const envelope = { kind: 'input', id, message }
        if (this.booted) this.send(envelope)
        else {
            const bytes = serialize(envelope).byteLength
            if (
                this.queue.length >= MAX_MESSAGES ||
                this.queueBytes + bytes > MAX_BYTES
            )
                throw new Error('Child host startup input queue is full')
            this.queue.push(envelope)
            this.queueBytes += bytes
        }
    }

    private onMessage(message: Envelope) {
        if (message.kind === 'telemetry') {
            if (activeEpoch && message.epoch === activeEpoch)
                getTelemetryService()?.recordHapEvents(message.hapEvents)
            return
        }
        if (message.kind === 'characteristicState') {
            const entry = this.services.get(message.id)
            if (!entry || entry.definition.generation !== message.generation)
                return
            const store = valueStore(this.RED, true)!
            store.apply(message.id, message.update)
            if ('keys' in message.update) void store.flush()
            return
        }
        if (message.kind === 'reply') {
            const pending = this.pending.get(message.requestId!)
            if (!pending) return
            this.pending.delete(message.requestId!)
            clearTimeout(pending.timer)
            if (message.error) pending.reject(new Error(message.error))
            else pending.resolve(message.value)
        } else if (message.kind === 'booted') {
            this.booted = true
            this.unsubscribeRate?.()
            this.unsubscribeRate = followRateConsent((epoch) => {
                if (this.stopped) return
                try {
                    this.send({ kind: 'rateConsent', epoch })
                } catch (error) {
                    this.hostNode.warn(
                        'Failed to update rate consent: ' + String(error)
                    )
                }
            })
            clearTimeout(this.startupTimer)
            for (const id of this.bootServices) {
                if (
                    !this.services.has(id) ||
                    this.services.get(id)!.node !== this.bootNodes.get(id)
                ) {
                    this.rpc('remove', {
                        id,
                        removed: this.removedDuringBoot.get(id) ?? true,
                    }).catch((error) => this.hostNode.warn(error.message))
                }
            }
            for (const { definition, node } of this.services.values()) {
                if (
                    !this.bootServices.has(node.id) ||
                    this.bootNodes.get(node.id) !== node
                )
                    this.addService(definition).catch((error) =>
                        node.error(error.message)
                    )
            }
            this.removedDuringBoot.clear()
            this.bootNodes.clear()
            const queued = this.queue.splice(0)
            this.queueBytes = 0
            for (const item of queued) {
                try {
                    this.send(item)
                } catch (error) {
                    this.hostNode.warn(String(error))
                }
            }
        } else if (message.kind === 'host') {
            this.hostNode.published = message.published
            this.hostNode.paired = message.paired
            this.port = message.port
        } else if (message.kind === 'state') {
            const state = message.state as ServiceState
            const entry = this.services.get(state.id)
            if (!entry) return
            this.states.set(state.id, state)
            const service = Service.deserialize(state.service)
            entry.node.service = service
            entry.node.accessory = new Accessory(
                state.accessoryName,
                state.accessoryId
            )
            entry.node.accessory.addService(service)
            entry.node.reachable = state.reachable
            entry.node.configured = true
            entry.node.supported = new Set(
                service.characteristics.map(
                    (characteristic) => characteristic.constructor.name
                )
            )
        } else if (message.kind === 'output') {
            this.services.get(message.id)?.node.send(message.message)
        } else if (message.kind === 'status') {
            this.services.get(message.id)?.node.status(message.status)
        } else if (message.kind === 'log') {
            const node = this.services.get(message.id)?.node ?? this.hostNode
            if (message.level === 'error') {
                if (message.source === undefined) node.error(message.message)
                else node.error(message.message, message.source)
            } else node.warn(message.message)
        }
    }

    rpc(kind: string, fields: Record<string, any> = {}): Promise<any> {
        if (this.stopped && kind !== 'shutdown')
            return Promise.reject(new Error('Child host is closing'))
        if (!this.booted && kind !== 'shutdown')
            return Promise.reject(new Error('Child host is starting'))
        if (this.pending.size >= MAX_MESSAGES)
            return Promise.reject(new Error('Too many child host requests'))
        return new Promise((resolve, reject) => {
            const requestId = ++this.sequence
            const timer = setTimeout(() => {
                this.pending.delete(requestId)
                reject(new Error(`Child host ${kind} request timed out`))
            }, 15000)
            this.pending.set(requestId, { resolve, reject, timer })
            try {
                this.send({ kind, ...fields, requestId })
            } catch (error) {
                clearTimeout(timer)
                this.pending.delete(requestId)
                reject(error)
            }
        })
    }

    refreshCharacteristics() {
        if (this.booted && !this.stopped)
            this.rpc('custom', {
                definitions: customDefinitions(),
                logLevel: resolveLogLevel(),
            }).catch((error) => this.hostNode.warn(error.message))
    }

    async close(removed: boolean) {
        if (this.stopped) return
        this.stopped = true
        if (this.startTimer) clearImmediate(this.startTimer)
        clearTimeout(this.restartTimer)
        clearTimeout(this.startupTimer)
        this.queue = []
        this.queueBytes = 0
        const child = this.child
        if (!child || this.exitedChildren.has(child)) {
            try {
                if (child)
                    refreshHostPersistence(
                        this.hostNode.bridgeUsername,
                        this.RED.settings.userDir ??
                            path.join(os.homedir(), '.node-red')
                    )
            } finally {
                this.services.clear()
                this.states.clear()
            }
            return
        }
        const exited = new Promise<void>((resolve) =>
            child.once('close', () => resolve())
        )
        const force = setTimeout(() => {
            this.hostNode.warn(
                'Child host graceful shutdown timed out; terminating it'
            )
            child.kill('SIGKILL')
        }, 10000)
        try {
            if (child.connected)
                await this.rpc('shutdown', { removed }).catch(() => {})
            await exited
            refreshHostPersistence(
                this.hostNode.bridgeUsername,
                this.RED.settings.userDir ??
                    path.join(os.homedir(), '.node-red')
            )
        } finally {
            clearTimeout(force)
            this.services.clear()
            this.states.clear()
        }
    }
}

export function attachChildService(
    RED: NodeAPI,
    node: HAPServiceNodeType
): boolean {
    const definitions = new Map<string, any>()
    RED.nodes.eachNode?.((definition) =>
        definitions.set(definition.id, definition)
    )
    let config: any = node.config
    const seen = new Set<string>()
    while (config && !seen.has(config.id)) {
        seen.add(config.id)
        if (config.isParent !== false) {
            const id = config.hostType == 1 ? config.accessoryId : config.bridge
            const host = RED.nodes.getNode(id) as HAPHostNodeType | undefined
            if (!host?.childProcess) return false
            host.childProcess.registerService(node, {
                ...node.config,
                id: node.id,
                type: node.type,
            })
            return true
        }
        config =
            definitions.get(config.parentService) ??
            (RED.nodes.getNode(config.parentService) as any)?.config
    }
    return false
}

export function refreshChildHosts(RED: NodeAPI) {
    RED.nodes.eachNode?.((definition) => {
        if (!serviceTypes.has(definition.type))
            (
                RED.nodes.getNode(definition.id) as HAPHostNodeType | undefined
            )?.childProcess?.refreshCharacteristics()
    })
}
