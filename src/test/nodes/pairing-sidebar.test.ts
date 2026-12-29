import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { expect, it, vi } from 'vitest'

const html = readFileSync('build/nodes/nrchkb.html', 'utf8')
const helpers = html.slice(
    html.indexOf('const findSidebarCard ='),
    html.indexOf('const updateEmptySidebarState =')
)

it('does not reuse a QR card awaiting removal when its host republishes', () => {
    const data = new Map<string, boolean>()
    const card = {
        attr: () => 'bridge1',
        data(key: string, value?: boolean) {
            if (value !== undefined) data.set(key, value)
            return data.get(key)
        },
        remove: vi.fn(),
    }
    const slideUpElement = vi.fn()
    const { findSidebarCard, removeSidebarCard } = vm.runInNewContext(
        `${helpers}\n;({ findSidebarCard, removeSidebarCard })`,
        {
            $: (element: unknown) => element,
            sidebarList: {
                children: () => ({
                    filter: (predicate: () => boolean) =>
                        [card].filter((item) => predicate.call(item)),
                }),
            },
            slideUpElement,
        }
    )
    expect(findSidebarCard('bridge1')).toHaveLength(1)
    removeSidebarCard(card)
    expect(card.remove).not.toHaveBeenCalled()
    expect(findSidebarCard('bridge1')).toHaveLength(0)
    slideUpElement.mock.calls[0][2]()
    expect(card.remove).toHaveBeenCalledOnce()
})
