// @vitest-environment jsdom

import jquery from 'jquery'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import serviceHtml from '../../../build/nodes/service2.html?raw'
import { appendNRCHKBLogLevelRow, sortSelectOptionsByLabel } from '../config'
import { prepareService, saveService } from './service-form'
import type { ServiceNode } from './types'

const template = serviceHtml
    .split(
        '<script data-template-name="homekit-service2" type="text/x-red">'
    )[1]
    .split('</script>')[0]
const metadata = {
    id: 'external',
    name: 'External',
    version: '1',
    capabilities: {},
    editor: {
        sections: [
            {
                fields: [
                    { path: 'enabled', type: 'checkbox', label: 'Enabled' },
                ],
            },
        ],
    },
}
let respond: (plugins: unknown[]) => void
function open(node: ServiceNode) {
    document.body.innerHTML = '<form id="dialog-form">' + template + '</form>'
    prepareService.call(node)
    return respond
}
beforeEach(() => {
    vi.stubGlobal('$', jquery)
    vi.stubGlobal('nrchkbText', (_key: string, fallback: string) => fallback)
    vi.stubGlobal('RED', {
        nodes: {
            filterNodes: () => [],
            subflow: () => undefined,
            eachNode: vi.fn(),
        },
        notify: vi.fn(),
        comms: { subscribe: vi.fn() },
    })
    vi.stubGlobal('serviceTypes', { Switch: {}, Camera: {} })
    vi.stubGlobal('nrchkbMountValues', vi.fn())
    vi.stubGlobal('appendNRCHKBLogLevelRow', appendNRCHKBLogLevelRow)
    vi.stubGlobal('sortSelectOptionsByLabel', sortSelectOptionsByLabel)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    vi.spyOn(jquery, 'getJSON').mockImplementation(
        (_url, callback: unknown) => {
            if (typeof callback !== 'function')
                throw Error('Missing metadata callback')
            respond = (plugins) => callback(plugins)
            return jquery.Deferred().promise() as JQuery.jqXHR
        }
    )
})
afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
const service = { id: 's', z: 'flow', serviceName: 'Switch', outputs: 1 }
it('keeps opaque plugin values on Done even when metadata declares fields', () => {
    const node = {
        ...service,
        plugins: [{ id: 'external', config: ['custom'] }],
    }
    open(node)([metadata])
    expect($('#node-input-plugins').val()).toBe(JSON.stringify(node.plugins))
    saveService.call(node)
    expect($('#node-input-plugins')).toHaveLength(0)
    expect(node.plugins[0].config).toEqual(['custom'])
})
it('keeps plugin edits in the draft when the dialog is cancelled', () => {
    const node = {
        ...service,
        plugins: [{ id: 'external', config: { enabled: true } }],
    }
    open(node)([metadata])
    const input = $('[data-plugin-config-path="enabled"]')
    expect(input.prop('checked')).toBe(true)
    input.prop('checked', false).trigger('change')
    expect(
        JSON.parse(String($('#node-input-plugins').val()))[0].config.enabled
    ).toBe(false)
    document.body.replaceChildren()
    expect(node.plugins[0].config.enabled).toBe(true)
})
it('ignores metadata for a previously closed service dialog', () => {
    const stale = open({ ...service, plugins: [{ id: 'external' }] })
    open({ ...service, id: 'new', plugins: [{ id: 'another' }] })
    stale([metadata])
    expect($('#node-input-plugins').val()).toBe('[{"id":"another"}]')
})
it('moves the existing camera snapshot link without a command plugin', () => {
    const node = {
        ...service,
        serviceName: 'Camera',
        outputMode: 'events',
        outputs: 2,
    }
    open(node)([])
    $('#node-input-outputMode').val('legacy')
    saveService.call(node)
    expect(JSON.parse(String($('#node-input-outputs').val()))).toEqual({
        0: 0,
        1: 2,
        set: 1,
    })
})
