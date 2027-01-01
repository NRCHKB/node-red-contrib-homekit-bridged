import type { PluginHooks } from './registry/types'

type Target = {
    input: NonNullable<PluginHooks['input']>
    active: Set<AbortController>
}

type Result =
    | { success: true; data: unknown }
    | { success: false; error: string; skipped?: boolean }

const fields = new Set(['command', 'order', 'timeout', 'onError'])

function isRecord(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') return false
    const prototype = Object.getPrototypeOf(value)
    return prototype === null || Object.getPrototypeOf(prototype) === null
}

function parse(id: string, value: unknown, target?: Target) {
    if (!target) throw Error('Unknown or non-command plugin: ' + id)
    if (
        !isRecord(value) ||
        !Object.hasOwn(value, 'command') ||
        value.command === undefined ||
        Object.keys(value).some((key) => !fields.has(key))
    )
        throw Error('Invalid command envelope for ' + id)
    const { command, order = 100, timeout = 10000, onError = 'stop' } = value
    if (typeof order !== 'number' || !Number.isFinite(order) || order === 0)
        throw Error('Expected finite non-zero order for ' + id)
    if (
        typeof timeout !== 'number' ||
        !Number.isInteger(timeout) ||
        timeout < 100 ||
        timeout > 60000
    )
        throw Error('Expected timeout of 100 to 60000 ms for ' + id)
    if (onError !== 'stop' && onError !== 'continue')
        throw Error('Expected onError of stop or continue for ' + id)
    return { id, target, command, order, timeout, onError }
}

async function invoke({ target, command, timeout }: ReturnType<typeof parse>) {
    const controller = new AbortController()
    const { signal } = controller
    target.active.add(controller)
    const timer = setTimeout(
        () => controller.abort(Error(`Timed out after ${timeout} ms`)),
        timeout
    )
    try {
        const aborted = new Promise<never>((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {
                once: true,
            })
        })
        return await Promise.race([aborted, target.input(command, signal)])
    } finally {
        clearTimeout(timer)
        target.active.delete(controller)
    }
}

export async function executeCommands(
    plugins: unknown,
    resolve: (id: string) => Target | undefined,
    closing: () => boolean,
    applyPayload?: () => Promise<void>
) {
    if (!isRecord(plugins) || !Object.keys(plugins).length)
        throw Error('Expected a non-empty msg.nrchkb.plugins object')
    // Validate the entire envelope before any plugin or HAP write runs.
    type Step =
        ReturnType<typeof parse> | { order: 0; write: () => Promise<void> }
    const steps: Step[] = Object.entries(plugins).map(([id, value]) =>
        parse(id, value, resolve(id))
    )
    if (applyPayload) steps.push({ order: 0, write: applyPayload })
    steps.sort((a, b) => a.order - b.order)
    const results: Record<string, Result> = {}
    const errors: string[] = []
    let stopped = false
    for (const step of steps) {
        if (closing()) break
        if ('write' in step) {
            if (stopped) continue
            try {
                await step.write()
            } catch (error) {
                errors.push('Characteristic update failed: ' + String(error))
                stopped = true
            }
            continue
        }
        if (stopped) {
            results[step.id] = {
                success: false,
                skipped: true,
                error: 'Execution stopped',
            }
            continue
        }
        try {
            results[step.id] = { success: true, data: await invoke(step) }
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            results[step.id] = { success: false, error: message }
            errors.push(step.id + ': ' + message)
            stopped = step.onError === 'stop'
        }
    }
    return { results, errors }
}
