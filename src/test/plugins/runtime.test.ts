import { Accessory, Characteristic, uuid } from '@homebridge/hap-nodejs'
import { expect, it, vi } from 'vitest'
import type HAPService2NodeType from '../../lib/types/HAPService2NodeType'

const {
    pluginRuntime,
    pluginInput,
    notifyPlugins,
    detachPlugins,
    pluginCommand,
} =
    require('../../../build/plugins/runtime') as typeof import('../../plugins/runtime')

it('scopes commands by owner and plugin, and service events by accessory', async () => {
    const device = new Accessory('Device', uuid.generate('runtime'))
    const owner = { error: vi.fn() } as unknown as HAPService2NodeType
    const other = { error: vi.fn() } as unknown as HAPService2NodeType
    const changed = vi.fn(),
        offline = vi.fn(),
        detach = vi.fn(),
        handle = vi.fn().mockReturnValue(12)
    const first = pluginRuntime(owner, device, 'a')
    first.register({
        input: handle,
        admin: () => 1,
        servicesChanged: changed,
        unavailable: offline,
        detach,
    })
    pluginRuntime(other, device, 'a').register({
        admin: () => 2,
        servicesChanged: () => {
            throw Error('fixture')
        },
    })
    expect(() =>
        pluginRuntime(owner, device, 'a').register({
            input: handle,
        })
    ).toThrow('Duplicate')
    expect(await pluginCommand(owner, 'a', {})).toBe(1)
    expect(await pluginCommand(other, 'a', {})).toBe(2)
    await expect(pluginCommand(owner, 'b', {})).rejects.toThrow()
    await expect(pluginInput(other, { a: { command: 3 } })).rejects.toThrow(
        'non-command'
    )
    expect(await pluginInput(owner, { a: { command: 3 } })).toEqual({
        results: { a: { success: true, data: 12 } },
        errors: [],
    })
    expect(handle).toHaveBeenCalledWith(3, expect.any(AbortSignal))
    notifyPlugins(device)
    expect(other.error).toHaveBeenCalled()
    expect(changed).toHaveBeenCalledOnce()
    const c = new Characteristic.On()
    notifyPlugins(device, c)
    expect(offline).toHaveBeenCalledWith(c)
    await detachPlugins(owner, true)
    await detachPlugins(owner, true)
    expect(detach).toHaveBeenCalledExactlyOnceWith(true)
    notifyPlugins(device)
    expect(changed).toHaveBeenCalledOnce()
    await expect(pluginInput(owner, { a: { command: 1 } })).rejects.toThrow(
        'Unknown'
    )
    await expect(pluginCommand(owner, 'a', {})).rejects.toThrow()
    expect(await pluginCommand(other, 'a', {})).toBe(2)
    await detachPlugins(other, false)
    owner.nrchkbClosing = true
    expect(() => first.register({})).toThrow('closing')
})

function fixture() {
    const node = { error: vi.fn() } as unknown as HAPService2NodeType
    const device = new Accessory('Device', uuid.generate('commands'))
    const calls: string[] = []
    const write = vi.fn(async () => {
        await Promise.resolve()
        calls.push('payload')
    })
    const register = (id: string, handler?: (signal: AbortSignal) => unknown) =>
        pluginRuntime(node, device, id).register({
            input: async (_, signal) => {
                calls.push(id)
                return handler ? await handler(signal) : id
            },
        })
    return { node, calls, register, write }
}

it('awaits each step and preserves declaration order for equal priorities', async () => {
    const { node, calls, register, write } = fixture()
    register('pkg:before', async () => {
        await Promise.resolve()
        calls.push('finished')
    })
    register('pkg:z')
    register('pkg:a')
    register('pkg:early')
    const batch = {
        'pkg:z': { command: {} },
        'pkg:before': { order: -1, command: {} },
        'pkg:a': { order: 100, command: {} },
        'pkg:early': { order: 1, command: {} },
    }
    const { results, errors } = await pluginInput(node, batch, write)
    expect(errors).toEqual([])
    expect(Object.keys(results)).toHaveLength(4)
    expect(calls).toEqual([
        'pkg:before',
        'finished',
        'payload',
        'pkg:early',
        'pkg:z',
        'pkg:a',
    ])
    calls.length = 0
    await pluginInput(node, { 'pkg:before': batch['pkg:before'] }, write)
    expect(calls).toEqual(['pkg:before', 'finished', 'payload'])
})

it('rejects the whole batch before any side effects on invalid routing or metadata', async () => {
    const { node, calls, register, write } = fixture()
    register('pkg:first')
    register('pkg:second')
    const first = { 'pkg:first': { command: true, order: -1 } }
    for (const invalid of [
        null,
        [],
        {},
        'bad',
        { ...first, 'pkg:missing': { command: true } },
        ...[
            {},
            null,
            [],
            { command: undefined },
            ...[
                { order: 0 },
                { order: NaN },
                { order: Infinity },
                { order: '1' },
                { timeout: 99 },
                { timeout: 60001 },
                { timeout: 100.5 },
                { onError: 'ignore' },
                { typo: 1 },
            ].map((fields) => ({ command: true, ...fields })),
        ].map((value) => ({ ...first, 'pkg:second': value })),
    ])
        await expect(pluginInput(node, invalid, write)).rejects.toThrow()
    expect(calls).toEqual([])
})

it.each(['stop', 'continue'])(
    'reports failures and respects %s before payload',
    async (policy) => {
        const { node, calls, register, write } = fixture()
        register('pkg:bad', () => {
            throw Error('failed')
        })
        register('pkg:after')
        const { results, errors } = await pluginInput(
            node,
            {
                'pkg:bad': {
                    command: {},
                    order: -1,
                    onError: policy === 'stop' ? undefined : policy,
                },
                'pkg:after': { command: {} },
            },
            write
        )
        expect(errors).toEqual(['pkg:bad: failed'])
        expect(results['pkg:bad']).toEqual({ success: false, error: 'failed' })
        expect(calls).toEqual(
            policy === 'stop'
                ? ['pkg:bad']
                : ['pkg:bad', 'payload', 'pkg:after']
        )
        expect(results['pkg:after']).toMatchObject(
            policy === 'stop'
                ? { success: false, skipped: true }
                : { success: true }
        )
    }
)

it.each([100, undefined, 60000])(
    'aborts on timeout %s and ignores late completion',
    async (timeout) => {
        const { node, calls, register, write } = fixture()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        try {
            let finish!: () => void
            const late = new Promise<void>((resolve) => {
                finish = resolve
            })
            const abort = vi.fn()
            register('pkg:slow', (signal) => {
                signal.addEventListener('abort', abort)
                return late
            })
            const timers = vi.getTimerCount()
            const pending = pluginInput(
                node,
                {
                    'pkg:slow': {
                        command: {},
                        order: -1,
                        timeout,
                        onError: 'continue',
                    },
                },
                write
            )
            await vi.advanceTimersByTimeAsync((timeout ?? 10000) - 1)
            expect(abort).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1)
            const result = await pending
            expect(abort).toHaveBeenCalledOnce()
            expect(calls).toEqual(['pkg:slow', 'payload'])
            finish()
            await late
            expect(result.results['pkg:slow']).toMatchObject({
                success: false,
                error: expect.stringContaining('Timed out'),
            })
            expect(vi.getTimerCount()).toBe(timers)
        } finally {
            vi.useRealTimers()
        }
    }
)

it('aborts active commands on detach and prevents queued writes', async () => {
    const { node, calls, register, write } = fixture()
    register('pkg:slow', () => new Promise(() => {}))
    const pending = pluginInput(
        node,
        { 'pkg:slow': { command: {}, order: -1, onError: 'continue' } },
        write
    )
    await detachPlugins(node, false)
    expect((await pending).errors[0]).toContain('closing')
    expect(calls).toEqual(['pkg:slow'])
})
