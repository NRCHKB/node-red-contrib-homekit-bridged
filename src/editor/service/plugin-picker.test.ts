// @vitest-environment jsdom
import jquery from 'jquery'
import { afterEach, expect, it, vi } from 'vitest'
import catalog from '../../../registered-plugins.json'
import { pluginPicker } from './plugin-picker'
import type { Plugin } from './types'

afterEach(() => {
    document.body.replaceChildren()
    Reflect.deleteProperty(jquery.fn, 'dialog')
    vi.unstubAllGlobals()
})

it('refreshes each opening, filters recommendations and hands searches to Palette Manager', () => {
    vi.stubGlobal('$', jquery)
    vi.stubGlobal('nrchkbText', (_key: string, label: string) => label)
    const invoke = vi.fn()
    const events = jquery({})
    vi.stubGlobal('RED', {
        user: { hasPermission: () => true },
        events,
        userSettings: { show: vi.fn() },
        actions: { list: () => [{ id: 'core:manage-palette' }], invoke },
    })
    Reflect.set(jquery.fn, 'dialog', function (this: JQuery, options: unknown) {
        if (options === 'close') this.remove()
        else this.appendTo(document.body)
        return this
    })
    const service = jquery('<input/>').val('Switch')
    const installed: Plugin[] = []
    const refresh = vi.fn((open: () => void) => open())
    const picker = pluginPicker(installed, service, () => [], vi.fn(), refresh)
    const suggestion = catalog.plugins.find((entry) => entry.recommended)
    if (!suggestion) throw Error('Expected catalog recommendation')
    picker.openAddPluginDialog()
    expect(jquery('button[title]')).toHaveLength(0)
    jquery('button').last().trigger('click')
    expect(invoke).not.toHaveBeenCalled()
    events.trigger('editor:change')
    expect(invoke).toHaveBeenCalledWith('core:manage-palette', {
        view: 'install',
        filter: 'nrchkb-plugin',
    })
    service.val('Camera')
    picker.openAddPluginDialog()
    jquery('button[title]').first().trigger('click')
    events.trigger('editor:change')
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenLastCalledWith('core:manage-palette', {
        view: 'install',
        filter: suggestion.package,
    })
    installed.push({
        id: 'fixture',
        packageName: suggestion.package,
        displayName: 'Fixture',
        pluginName: 'fixture',
        author: 'Example',
        description: 'Test',
        version: '1',
        capabilities: {},
        apiVersion: 2,
    })
    picker.openAddPluginDialog()
    expect(refresh).toHaveBeenCalledTimes(3)
    expect(jquery('button[title]')).toHaveLength(0)
    expect(jquery('button:disabled').text()).toContain('requires API 1')
})
