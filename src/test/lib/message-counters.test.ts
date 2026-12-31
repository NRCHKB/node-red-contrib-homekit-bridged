import { afterEach, expect, it, vi } from 'vitest'
import {
    followRateConsent,
    MessageCounters,
    recordFlowInput,
    recordHapRequest,
    setActiveCounters,
    WorkerCounters,
} from '../../lib/telemetry/MessageCounters'

afterEach(() => {
    setActiveCounters()
    vi.useRealTimers()
})

it('leaves a worker idle until approved and unsubscribes closed hosts', () => {
    vi.useFakeTimers()
    const worker = new WorkerCounters(vi.fn())
    const update = vi.fn((epoch: number) => worker.configure(epoch))
    const stop = followRateConsent(update)
    setActiveCounters(new MessageCounters(Date.now))
    expect(update).not.toHaveBeenCalled()
    expect(recordHapRequest).toBeUndefined()
    expect(recordFlowInput).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    stop()
    const active = new MessageCounters(Date.now)
    active.configure(true)
    setActiveCounters(active)
    expect(update).not.toHaveBeenCalled()
})

it('counts identical requests locally and in a worker only during approved windows', () => {
    vi.useFakeTimers()
    const counts = new MessageCounters(Date.now)
    counts.configure(true)
    setActiveCounters(counts)
    recordHapRequest?.()
    recordHapRequest?.()
    const send = vi.fn()
    const worker = new WorkerCounters(send)
    const stop = followRateConsent((epoch) => worker.configure(epoch))
    recordHapRequest?.()
    recordHapRequest?.()
    vi.advanceTimersByTime(60000)
    expect(send).toHaveBeenCalledWith(
        expect.any(Number),
        counts.snapshot().hapEvents
    )
    expect(counts.snapshot().hapEvents).toBe(2)
    recordHapRequest?.()
    setActiveCounters()
    expect(recordHapRequest).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    setActiveCounters(counts)
    vi.advanceTimersByTime(60000)
    expect(send).toHaveBeenCalledTimes(1)
    setActiveCounters()
    stop()
})
