// @vitest-environment jsdom
import jquery from 'jquery'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createTelemetry } from './telemetry'

beforeEach(() => {
    vi.stubGlobal('$', jquery)
    vi.stubGlobal('RED', {
        nodes: { eachNode: vi.fn() },
        notify: vi.fn(),
        comms: { subscribe: vi.fn() },
    })
})
afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
it('keeps approval disabled for a malformed server response', async () => {
    const ajax = vi.spyOn(jquery, 'ajax').mockImplementation(
        () =>
            jquery
                .Deferred()
                .resolve({
                    hasWritePermission: 'false',
                    decisionMade: true,
                    revision: 1,
                    needsPrompt: true,
                    scopes: {},
                })
                .promise() as JQuery.jqXHR
    )
    createTelemetry().mount($('body'))
    await vi.waitFor(() =>
        expect($('.nrchkb-telemetry-status').text()).toContain(
            'Invalid telemetry response'
        )
    )
    expect($('.nrchkb-telemetry-actions button:enabled')).toHaveLength(0)
    expect(ajax).toHaveBeenCalledOnce()
})
it('saves an unchanged renewal without enabling additional scopes or fetching a preview', async () => {
    const status = {
        decisionMade: true,
        needsPrompt: true,
        hasWritePermission: true,
        revision: 7,
        scopes: {
            nrchkb_version: true,
            runtime_env: false,
            usage_counts: false,
            used_plugins: false,
            daily_message_rate: false,
        },
    }
    const ajax = vi
        .spyOn(jquery, 'ajax')
        .mockImplementation(
            () => jquery.Deferred().resolve(status).promise() as JQuery.jqXHR
        )
    createTelemetry().mount($('body'))
    const approve = $('.nrchkb-telemetry-btn-primary')
    await vi.waitFor(() => expect(approve.prop('disabled')).toBe(false))
    expect($('[data-scope]:checked')).toHaveLength(1)
    approve.trigger('click')
    expect(ajax).toHaveBeenCalledTimes(2)
    expect(ajax).toHaveBeenLastCalledWith(
        expect.objectContaining({
            url: 'nrchkb/telemetry/consent',
            data: expect.stringContaining('"expectedRevision":7'),
        })
    )
    await vi.waitFor(() => expect(RED.notify).toHaveBeenCalled())
})
