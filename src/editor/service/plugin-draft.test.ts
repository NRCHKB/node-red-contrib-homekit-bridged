import { expect, it } from 'vitest'
import { normalizePlugins, readPluginConfig } from './plugin-config'
import { pluginDraft } from './plugin-draft'

it.each([null, 'profile', true, [1, 2]].map((config) => ({ config })))(
    'retains opaque plugin data $config',
    ({ config }) => {
        const entries = [{ id: 'external', config }]
        const parsed = normalizePlugins(JSON.stringify(entries))
        expect(parsed).toEqual(entries)
        expect(readPluginConfig({} as JQuery, parsed[0])).toEqual(config)
    }
)

it('keeps the original config after edits and reordering', () => {
    const original = { id: 'external', config: { key: 'original' } }
    const draft = pluginDraft({
        id: 's',
        z: 'flow',
        outputs: 1,
        plugins: [original],
    })
    original.config.key = 'edited'
    expect(draft.getInitialPluginEntry(original, 2)?.config).toEqual({
        key: 'original',
    })
})
it('never re-adds an automatic camera plugin after explicit removal', () => {
    const draft = pluginDraft({ id: 's', z: 'flow', outputs: 1 })
    expect(draft.shouldSeedCamera('Camera', undefined)).toBe(true)
    draft.markConfigured()
    expect(draft.shouldSeedCamera('Camera', undefined)).toBe(false)
})
