import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

const childProcess = require('node:child_process')
const { ChildHost } = require('../../../build/lib/runtime/ChildHost')

function createHost(data: unknown = '') {
    vi.useFakeTimers()
    const child = Object.assign(new EventEmitter(), {
        connected: true,
        send: vi.fn(),
        kill: vi.fn(),
    })
    const fork = vi.spyOn(childProcess, 'fork').mockReturnValue(child)
    const host = {
        id: 'aabbccddeeff',
        hostType: 0,
        config: { firmwareRev: '1.0.0', data },
        error: vi.fn(),
        warn: vi.fn(),
    }
    const runtime = new ChildHost(host, {
        settings: { userDir: process.cwd() },
        nodes: { eachNode() {} },
        plugins: { getByType: () => [] },
    })
    return { child, fork, host, runtime }
}

describe('child host startup failure containment', () => {
    afterEach(() => {
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    it.each(['oversized', 'unserializable', 'fork', 'send'])(
        'contains a %s bootstrap failure',
        (failure) => {
            const { child, fork, host } = createHost(
                failure === 'oversized'
                    ? 'x'.repeat(1024 * 1024)
                    : failure === 'unserializable'
                      ? () => {}
                      : ''
            )
            if (failure === 'fork')
                fork.mockImplementationOnce(() => {
                    throw new Error('fork failed')
                })
            if (failure === 'send')
                child.send.mockImplementationOnce(() => {
                    throw new Error('send failed')
                })
            expect(() => vi.advanceTimersByTime(0)).not.toThrow()
            expect(host.error).toHaveBeenCalledWith(
                expect.stringMatching(/Child host .* failed/)
            )
            if (failure === 'send')
                expect(child.kill).toHaveBeenCalledWith('SIGKILL')
            if (failure === 'oversized' || failure === 'unserializable')
                expect(fork).not.toHaveBeenCalled()
        }
    )

    it('terminates a worker that never acknowledges bootstrap', () => {
        const { child, host } = createHost()
        vi.advanceTimersByTime(0)
        vi.advanceTimersByTime(29999)
        expect(child.kill).not.toHaveBeenCalled()

        vi.advanceTimersByTime(1)
        expect(child.kill).toHaveBeenCalledWith('SIGKILL')
        expect(host.error).toHaveBeenCalledWith(
            'Child host did not initialize within 30 seconds'
        )
    })

    it('terminates the worker immediately when bootstrap delivery fails asynchronously', () => {
        const { child, host } = createHost()
        vi.advanceTimersByTime(0)
        const [, delivered] = child.send.mock.calls[0]
        delivered(new Error('channel closed'))

        expect(host.warn).toHaveBeenCalledWith(
            'Child host IPC delivery failed: channel closed'
        )
        expect(child.kill).toHaveBeenCalledWith('SIGKILL')
        vi.advanceTimersByTime(30000)
        expect(child.kill).toHaveBeenCalledTimes(1)
    })

    it('bounds startup input and reports a delivery failure when flushing it', () => {
        const { child, host, runtime } = createHost()
        runtime.input('service', { payload: 'queued' })
        expect(() =>
            runtime.input('service', { payload: 'x'.repeat(1024 * 1024) })
        ).toThrow('Child host startup input queue is full')

        vi.advanceTimersByTime(0)
        child.connected = false
        child.emit('message', { kind: 'booted' })
        expect(child.send).toHaveBeenCalledTimes(1)
        expect(host.warn).toHaveBeenCalledWith(
            'Error: Child host is disconnected'
        )
    })

    it('settles pending requests on delivery failure, timeout, and child exit', async () => {
        const { child, runtime } = createHost()
        await expect(runtime.rpc('status')).rejects.toThrow(
            'Child host is starting'
        )
        vi.advanceTimersByTime(0)
        child.emit('message', { kind: 'booted' })
        await expect(
            runtime.rpc('status', { data: 'x'.repeat(1024 * 1024) })
        ).rejects.toThrow('Child host IPC buffer is full')

        const timedOut = expect(runtime.rpc('status')).rejects.toThrow(
            'Child host status request timed out'
        )
        vi.advanceTimersByTime(15000)
        await timedOut

        const exited = expect(runtime.rpc('status')).rejects.toThrow(
            'Child host exited'
        )
        child.emit('close')
        await exited
    })

    it('reports worker diagnostics and terminates the worker after a malformed state response', () => {
        const { child, host } = createHost()
        vi.advanceTimersByTime(0)
        child.emit('error', new Error('process error'))
        child.emit('message', {
            kind: 'log',
            level: 'warn',
            message: 'worker warning',
        })
        child.emit('message', {
            kind: 'log',
            level: 'error',
            message: 'worker error',
        })
        expect(host.warn).toHaveBeenCalledWith('worker warning')
        expect(host.error).toHaveBeenCalledWith('worker error')
        expect(host.error).toHaveBeenCalledWith(
            'Child host process failed: process error'
        )
        expect(child.kill).not.toHaveBeenCalled()

        child.emit('message', { kind: 'state', state: null })
        expect(host.error).toHaveBeenCalledWith(
            expect.stringContaining('Child host response failed:')
        )
        expect(child.kill).toHaveBeenCalledWith('SIGKILL')
    })

    it('cancels the scheduled fork when the host closes before startup', async () => {
        const { fork, runtime } = createHost()
        await runtime.close(false)
        vi.runAllTimers()

        expect(fork).not.toHaveBeenCalled()
        await expect(runtime.rpc('status')).rejects.toThrow(
            'Child host is closing'
        )
    })
})
