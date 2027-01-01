// @vitest-environment jsdom
import jquery from 'jquery'
import { afterEach, expect, it, vi } from 'vitest'
import { readPluginConfig } from './plugin-config'
import { pluginDraft } from './plugin-draft'
import { pluginPicker } from './plugin-picker'
import { pluginRenderer } from './plugin-renderer'
import { pluginSlots } from './plugin-slots'
import type { Plugin } from './types'

afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

const fixture = {
    id: 'test',
    packageName: 'fixture',
    pluginName: 'test',
    displayName: 'Test',
    author: 'Test',
    version: '1',
    description: 'Test',
    capabilities: {},
}

function render(plugin: Plugin) {
    vi.stubGlobal('$', jquery)
    vi.stubGlobal('nrchkbText', (_key: string, label: string) => label)
    document.body.innerHTML = '<div id="node-input-plugin-sections"></div>'
    const node = {
        id: 'node',
        z: 'flow',
        outputs: 1,
        plugins: [{ id: plugin.id }],
    }
    const picker = pluginPicker(
        [plugin],
        jquery('<input/>'),
        () => [],
        vi.fn(),
        vi.fn()
    )
    pluginRenderer(
        node,
        picker,
        pluginSlots(node),
        pluginDraft(node),
        vi.fn()
    ).renderPluginSections()
    return jquery('.nrchkb-plugin-section')
}

it('keeps hidden values and renders disclosures only for explicit collapsible sections', () => {
    const section = render({
        ...fixture,
        editor: {
            defaultConfig: { mode: 'auto', delay: 3 },
            sections: [
                {
                    title: 'General',
                    fields: [
                        {
                            path: 'mode',
                            label: 'Mode',
                            type: 'select',
                            options: ['auto', 'manual'].map((value) => ({
                                value,
                                label: value,
                            })),
                        },
                    ],
                },
                {
                    title: 'Advanced',
                    collapsed: false,
                    fields: [
                        {
                            path: 'delay',
                            label: 'Delay',
                            type: 'number',
                            visibleWhen: { mode: ['manual'] },
                        },
                    ],
                },
            ],
        },
    })
    expect(section.find('.nrchkb-plugin-overview-name').text()).toBe('General')
    expect(section.find('details.nrchkb-section[open] > summary').text()).toBe(
        'Advanced'
    )
    const delay = section.find('input')
    const row = delay.closest('.form-row')
    expect(row.css('display')).toBe('none')
    section.find('select').val('manual').trigger('change')
    expect(row.css('display')).not.toBe('none')
    delay.val('6')
    section.find('select').val('auto').trigger('change')
    expect(row.css('display')).toBe('none')
    expect(readPluginConfig(section, { id: 'test' })).toEqual({
        mode: 'auto',
        delay: 6,
    })
})

it('shows action results as text and confirms uploads and destructive actions', async () => {
    const section = render({
        ...fixture,
        editor: {
            sections: [{ fields: [] }],
            actions: {
                title: 'Manage',
                buttons: [
                    { action: 'stats', label: 'Refresh' },
                    {
                        action: 'import',
                        label: 'Import',
                        file: 'upload',
                        confirm: 'Import?',
                    },
                    {
                        action: 'reset',
                        label: 'Reset',
                        destructive: true,
                        confirm: 'Reset?',
                    },
                ],
            },
        },
    })
    const panel = section.find('details.nrchkb-section')
    expect(panel.prop('open')).toBe(false)
    panel.find('summary').trigger('click')
    expect(panel.prop('open')).toBe(true)
    const ajax = vi.fn().mockResolvedValue({ rows: { Count: '<b>1</b>' } })
    vi.spyOn(jquery, 'ajax').mockImplementation(ajax)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    panel.find('button').first().trigger('click')
    await vi.waitFor(() =>
        expect(panel.find('[role=status]').text()).toBe('Count<b>1</b>')
    )
    panel.find('.nrchkb-destructive').trigger('click')
    expect(confirm).toHaveBeenCalledWith('Reset?')
    expect(ajax).toHaveBeenCalledTimes(1)
    confirm.mockReturnValue(true)
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
        this: HTMLInputElement
    ) {
        Object.defineProperty(this, 'files', {
            value: [{ text: async () => '{"items":[1]}' }],
        })
        this.dispatchEvent(new Event('change'))
    })
    panel.find('button').eq(1).trigger('click')
    await vi.waitFor(() => expect(ajax).toHaveBeenCalledTimes(2))
    expect(confirm).toHaveBeenCalledWith('Import?')
    expect(JSON.parse(ajax.mock.calls[1][0].data)).toEqual({
        action: 'import',
        confirm: true,
        data: { items: [1] },
    })
})
