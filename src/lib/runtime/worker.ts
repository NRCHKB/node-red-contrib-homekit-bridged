import { EventEmitter } from 'node:events'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { serialize } from 'node:v8'
import { Characteristic, HAPStorage, Service } from '@homebridge/hap-nodejs'
import { registerEmbeddedPlugins } from '../../plugins/embedded'
import { pluginCommand } from '../../plugins/runtime'
import { Storage } from '../Storage'
import { setDefaultLogLevel } from '../utils/LogUtils'
import { eventOnly, managed, type StateChannel } from './CharacteristicState'
import {
    type Bootstrap,
    type Definition,
    type Envelope,
    installCustomDefinitions,
    type ServiceState,
} from './protocol'

// This runtime hosts only NRCHKB nodes. Node-RED flow execution stays in the
// parent. The shim implements the NodeAPI surface used by those nodes/plugins.
class HostRuntime {
    private readonly nodes = new Map<string, any>()
    private readonly definitions = new Map<string, Definition>()
    private readonly constructors = new Map<
        string,
        (this: any, config: any) => void
    >()
    private readonly plugins: any[] = []
    private readonly loadedPluginModules = new Set<string>()
    private readonly tracked = new Set<string>()
    private readonly scheduled = new Map<string, NodeJS.Immediate>()
    private watch?: NodeJS.Timeout
    private telemetryTimer?: NodeJS.Timeout
    private telemetryHapEvents = 0
    private readonly telemetryListeners = new Map<
        any,
        { get: () => void; set: () => void }
    >()
    private stopping = false
    private shutdownTask?: Promise<void>
    private sendingBytes = 0
    private host: any
    private port?: number
    private options?: Bootstrap
    private readonly RED: any

    constructor() {
        this.RED = {
            settings: { available: () => true },
            nodes: {
                registerType: (type: string, constructor: any) =>
                    this.constructors.set(type, constructor),
                createNode: (node: any, config: any) =>
                    this.createNode(node, config),
                getNode: (id: string) => this.nodes.get(id),
                eachNode: (visit: (config: any) => void) => {
                    for (const definition of this.definitions.values())
                        visit(definition.config)
                },
            },
            util: {
                evaluateNodeProperty: (name: string, type: string) => {
                    if (type !== 'env')
                        throw new Error('Unsupported worker property type')
                    return process.env[name]
                },
            },
            log: {
                warn: (message: string) =>
                    this.send({ kind: 'log', level: 'warn', message }),
            },
            plugins: {
                registerPlugin: (_id: string, definition: any) =>
                    this.plugins.push(definition),
                getByType: () => this.plugins,
            },
        }
    }

    private send(message: Envelope) {
        if (!process.connected) return
        const size = serialize(message).byteLength
        if (this.sendingBytes + size > 1024 * 1024) {
            // A silent drop could lose a command or a callback. Restart the host
            // through its normal failure path instead of growing without bound.
            console.error(
                'Child host output IPC buffer is full; restarting host'
            )
            process.exitCode = 1
            if (process.connected) process.disconnect!()
            throw new Error('Child host output IPC buffer is full')
        }
        this.sendingBytes += size
        process.send!(message, (error: Error | null) => {
            this.sendingBytes -= size
            if (error && !this.stopping) {
                process.exitCode = 1
                if (process.connected) process.disconnect!()
            }
        })
    }

    private createNode(node: any, config: any) {
        const emitter = new EventEmitter()
        for (const name of [
            'on',
            'once',
            'emit',
            'removeListener',
            'removeAllListeners',
            'listeners',
            'listenerCount',
            'off',
        ])
            node[name] = (emitter as any)[name].bind(emitter)
        const definition = this.definitions.get(config.id)
        Object.assign(node, {
            id: config.id,
            type: config.type,
            name: config.name,
            credentials: definition?.credentials ?? {},
            _alias: definition?.alias,
            _flow: definition?.flow,
            childAcceptedSetup: definition?.setupConfig,
        })
        if (definition?.generation) {
            node.stateChannel = {
                saved: definition.saved,
                send: (update) => {
                    if (
                        'keys' in update &&
                        !definition.saved &&
                        !update.keys.length
                    )
                        return
                    this.send({
                        kind: 'characteristicState',
                        id: node.id,
                        generation: definition.generation,
                        update,
                    })
                },
            } satisfies StateChannel
        }
        node.send = (message: unknown) =>
            this.send({ kind: 'output', id: node.id, message })
        node.status = (status: unknown) =>
            this.send({ kind: 'status', id: node.id, status })
        node.error = (message: unknown, source?: unknown) => {
            this.send({
                kind: 'log',
                level: 'error',
                id: node.id,
                message: String(message),
                source,
            })
            if (this.host?.id === node.id) this.hostState()
        }
        node.warn = (message: unknown) =>
            this.send({
                kind: 'log',
                level: 'warn',
                id: node.id,
                message: String(message),
            })
        node.log = node.debug = node.trace = () => {}
        node.pendingInput = []
        node.receive = (message: unknown) => {
            if (node.service && node.configured && !this.tracked.has(node.id))
                this.trackServices()
            if (node.listenerCount('input')) node.emit('input', message)
            else {
                if (node.pendingInput.length >= 100)
                    throw new Error(
                        `Child service ${node.id} input queue is full`
                    )
                node.pendingInput.push(message)
            }
            this.scheduleState(node)
        }
    }

    private construct(definition: Definition) {
        if (this.nodes.has(definition.config.id)) return
        const constructor = this.constructors.get(definition.config.type)
        if (!constructor)
            throw new Error(
                `Unsupported child config node type: ${definition.config.type}`
            )
        this.definitions.set(definition.config.id, definition)
        const node = Object.create(constructor.prototype)
        this.nodes.set(definition.config.id, node)
        constructor.call(node, definition.config)
    }

    private ensureWatching() {
        if (this.watch) return
        this.watch = setInterval(() => {
            if (!this.trackServices()) {
                clearInterval(this.watch)
                this.watch = undefined
            }
        }, 10)
    }

    private flushTelemetry() {
        if (this.telemetryHapEvents <= 0 || !process.connected) return
        const hapEvents = this.telemetryHapEvents
        this.telemetryHapEvents = 0
        try {
            this.send({ kind: 'telemetry', hapEvents })
        } catch {
            // Best-effort counter flush; never crash host worker for telemetry.
        }
    }

    private attachTelemetryListeners(node: any) {
        if (!node.service?.characteristics) return
        for (const characteristic of node.service.characteristics) {
            if (this.telemetryListeners.has(characteristic)) continue
            const onEvent = () => {
                this.telemetryHapEvents += 1
            }
            characteristic.on('get', onEvent)
            characteristic.on('set', onEvent)
            this.telemetryListeners.set(characteristic, {
                get: onEvent,
                set: onEvent,
            })
        }
    }

    private trackServices() {
        let waiting = false
        for (const [id, node] of this.nodes) {
            if (
                node.type !== 'homekit-service' &&
                node.type !== 'homekit-service2'
            )
                continue
            if (!node.configured) {
                waiting = true
                continue
            }
            if (!this.tracked.has(id)) {
                const restored = this.options?.restored.find(
                    (state) => state.id === id
                )
                if (restored) {
                    for (const saved of restored.service.characteristics) {
                        const characteristic =
                            node.service.characteristics.find(
                                (candidate: any) =>
                                    candidate.UUID === saved.UUID
                            )
                        if (
                            characteristic &&
                            !managed(characteristic) &&
                            !eventOnly(characteristic.UUID) &&
                            !characteristic.props.transient
                        )
                            characteristic.value = saved.value
                    }
                    node.reachable = restored.reachable
                    this.options!.restored = this.options!.restored.filter(
                        (state) => state.id !== id
                    )
                }
                this.tracked.add(id)
                this.attachTelemetryListeners(node)
                node.childStateListener = () => {
                    this.telemetryHapEvents += 1
                    this.scheduleState(node)
                }
                node.accessory.on(
                    'service-characteristic-change',
                    node.childStateListener
                )
                this.scheduleState(node)
            }
            if (node.listenerCount('input') && node.pendingInput.length) {
                for (const message of node.pendingInput.splice(0))
                    node.receive(message)
            }
        }
        return waiting
    }

    private state(node: any): ServiceState {
        return {
            id: node.id,
            accessoryId: node.accessory.UUID,
            accessoryName: node.accessory.displayName,
            service: Service.serialize(node.service),
            reachable: node.reachable,
            setupConfig: node.setupDone ? node.config : node.childAcceptedSetup,
        }
    }

    private scheduleState(node: any) {
        if (this.stopping || !node.service || this.scheduled.has(node.id))
            return
        this.scheduled.set(
            node.id,
            setImmediate(() => {
                this.scheduled.delete(node.id)
                if (this.nodes.has(node.id) && node.service)
                    this.send({ kind: 'state', state: this.state(node) })
            })
        )
    }

    private hostState() {
        this.send({
            kind: 'host',
            published: this.host.published,
            paired: this.host.paired,
            port: this.port,
        })
    }

    private async loadPluginModules(filenames: string[]) {
        for (const filename of filenames) {
            if (this.stopping) return
            if (this.loadedPluginModules.has(filename)) continue
            const module = require(filename)
            const register = module.default ?? module
            if (typeof register !== 'function')
                throw new Error(
                    `Child plugin module has no registration function: ${filename}`
                )
            await register(this.RED)
            this.loadedPluginModules.add(filename)
        }
    }

    async bootstrap(options: Bootstrap) {
        if (this.options) throw new Error('Child host was already initialized')
        this.options = options
        this.RED.settings.userDir = options.userDir
        HAPStorage.setCustomStoragePath(
            path.join(options.userDir, 'homekit-persist')
        )
        await Storage.init(options.userDir, 'nrchkb')
        if (this.stopping) return
        setDefaultLogLevel(options.logLevel)
        installCustomDefinitions(options.custom)
        registerEmbeddedPlugins()
        for (const name of [
            'bridge',
            'standalone',
            'service',
            'service2',
            'plugin-instance',
            'unifi-controller',
        ])
            require(`../../nodes/${name}`)(this.RED)
        await this.loadPluginModules(options.pluginModules)
        if (this.stopping) return
        const definitions = [
            options.host,
            ...options.dependencies,
            ...options.services,
        ]
        for (const definition of definitions)
            this.definitions.set(definition.config.id, definition)
        this.construct(options.host)
        this.host = this.nodes.get(options.host.config.id)
        const publish = this.host.publish.bind(this.host)
        this.host.publish = () => {
            // Restore cached values and complete all service setup before HAP can
            // advertise; the normal delayed-publish check remains authoritative.
            this.trackServices()
            const result = publish()
            this.hostState()
            return result
        }
        this.host.host.on('listening', (port: number) => {
            this.port = port
            this.hostState()
        })
        this.host.host.on('paired', () => this.hostState())
        this.host.host.on('unpaired', () => this.hostState())
        for (const definition of options.dependencies)
            this.construct(definition)
        for (const definition of options.services) this.construct(definition)
        this.telemetryTimer = setInterval(() => this.flushTelemetry(), 60000)
        this.telemetryTimer.unref?.()
        this.ensureWatching()
        this.send({ kind: 'booted' })
    }

    private async closeNode(id: string, removed: boolean) {
        const node = this.nodes.get(id)
        if (!node) return
        if (node.childStateListener)
            node.accessory?.removeListener(
                'service-characteristic-change',
                node.childStateListener
            )
        for (const listener of node.listeners('close')) {
            await new Promise<void>((resolve, reject) => {
                try {
                    const result = listener(removed, resolve)
                    if (result?.then) result.then(resolve, reject)
                    else if (listener.length < 2) resolve()
                } catch (error) {
                    reject(error)
                }
            })
        }
        node.removeAllListeners()
        this.nodes.delete(id)
        this.definitions.delete(id)
        this.tracked.delete(id)
        const scheduled = this.scheduled.get(id)
        if (scheduled) clearImmediate(scheduled)
        this.scheduled.delete(id)
    }

    shutdown(removed: boolean): Promise<void> {
        if (!this.shutdownTask) {
            this.stopping = true
            this.shutdownTask = this.dispose(removed)
        }
        return this.shutdownTask
    }

    private async dispose(removed: boolean) {
        clearInterval(this.watch)
        if (this.telemetryTimer) {
            clearInterval(this.telemetryTimer)
            this.telemetryTimer = undefined
        }
        this.flushTelemetry()
        for (const [characteristic, listeners] of this.telemetryListeners) {
            characteristic.removeListener?.('get', listeners.get)
            characteristic.removeListener?.('set', listeners.set)
        }
        this.telemetryListeners.clear()
        for (const timer of this.scheduled.values()) clearImmediate(timer)
        this.scheduled.clear()
        const ids = [...this.nodes.keys()]
            .filter((id) => id !== this.host?.id)
            .reverse()
        // Unpublish first, so the last Adaptive Lighting state is saved before
        // controllers/services dispose their timers or persistence ownership.
        if (this.host) await this.closeNode(this.host.id, removed)
        for (const id of ids) await this.closeNode(id, removed)
        Storage.clearCallbacks()
    }

    async handle(message: Envelope) {
        if (this.stopping && message.kind !== 'shutdown')
            throw new Error('Child host is closing')
        switch (message.kind) {
            case 'bootstrap':
                return this.bootstrap(message.options)
            case 'input':
                this.nodes.get(message.id)?.receive(message.message)
                return undefined
            case 'status': {
                const node = this.nodes.get(message.id)
                if (!node?.service)
                    throw new Error('Child service is not configured')
                return Service.serialize(node.service)
            }
            case 'plugin-command': {
                const node = this.nodes.get(message.id)
                if (!node) throw Error('Missing plugin host')
                return pluginCommand(node, message.pluginId, message.command)
            }
            case 'add':
                await this.loadPluginModules(message.pluginModules ?? [])
                if (this.stopping) return
                for (const definition of message.dependencies ?? []) {
                    const previous = this.definitions.get(definition.config.id)
                    if (previous && !isDeepStrictEqual(previous, definition))
                        await this.closeNode(definition.config.id, false)
                    this.construct(definition)
                }
                this.construct(message.definition)
                this.ensureWatching()
                return undefined
            case 'remove':
                return this.closeNode(message.id, message.removed)
            case 'custom': {
                installCustomDefinitions(message.definitions)
                setDefaultLogLevel(message.logLevel)
                for (const node of this.nodes.values()) {
                    if (!node.service || !node.characteristicProperties)
                        continue
                    for (const key of Object.keys(
                        node.characteristicProperties
                    )) {
                        const constructor = (Characteristic as any)[key]
                        if (!constructor) continue
                        const characteristic =
                            node.service.getCharacteristic(constructor)
                        characteristic.setProps(
                            node.characteristicProperties[key]
                        )
                        for (const [event, listener] of [
                            ['get', node.onCharacteristicGet],
                            ['set', node.onCharacteristicSet],
                            ['change', node.onCharacteristicChange],
                        ]) {
                            characteristic.removeListener(event, listener)
                            characteristic.on(event, listener)
                        }
                        node.bindState?.(key, characteristic)
                        node.supported.add(key)
                    }
                    this.scheduleState(node)
                }
                return undefined
            }
            case 'shutdown':
                return this.shutdown(message.removed)
            default:
                throw new Error(`Unknown child host message: ${message.kind}`)
        }
    }
}

if (require.main === module) {
    const runtime = new HostRuntime()
    let commands = Promise.resolve()
    process.on('message', (message: Envelope) => {
        commands = commands.then(async () => {
            try {
                const value = await runtime.handle(message)
                if (message.requestId && process.connected)
                    process.send!({
                        kind: 'reply',
                        requestId: message.requestId,
                        value,
                    })
                if (message.kind === 'shutdown' && process.connected)
                    process.disconnect?.()
            } catch (error) {
                const text =
                    error instanceof Error ? error.message : String(error)
                if (message.requestId && process.connected)
                    process.send!({
                        kind: 'reply',
                        requestId: message.requestId,
                        error: text,
                    })
                else if (process.connected)
                    process.send!({
                        kind: 'log',
                        level: 'error',
                        message: text,
                    })
                if (message.kind === 'bootstrap') {
                    await runtime.shutdown(false)
                    process.exitCode = 1
                    if (process.connected) process.disconnect?.()
                }
            }
        })
    })
    process.once('disconnect', () => {
        // Unref keeps normal shutdown natural, while bounding orphan lifetime
        // if a third-party plugin leaves resources running after its parent dies.
        setTimeout(() => process.kill(process.pid, 'SIGKILL'), 10000).unref()
        void runtime
            .shutdown(false)
            .catch((error) =>
                console.error(`Child host cleanup failed: ${error}`)
            )
    })
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
        process.once(signal, () => {
            void runtime.shutdown(false).finally(() => {
                process.exitCode = 0
                if (process.connected) process.disconnect?.()
            })
        })
}
