import { afterEach, expect, it, vi } from 'vitest'
import { pairingCards } from './cards'

afterEach(() => {
    vi.unstubAllGlobals()
})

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
    vi.stubGlobal('$', (item: unknown) => item)
    const list = {
        children: () => ({
            filter: (predicate: () => boolean) =>
                [card].filter((item) => predicate.call(item)),
        }),
    } as unknown as JQuery
    const { findSidebarCard, removeSidebarCard } = pairingCards(
        () => list,
        slideUpElement
    )
    expect(findSidebarCard('bridge1')).toHaveLength(1)
    removeSidebarCard(card as unknown as JQuery)
    expect(card.remove).not.toHaveBeenCalled()
    expect(findSidebarCard('bridge1')).toHaveLength(0)
    slideUpElement.mock.calls[0][2]()
    expect(card.remove).toHaveBeenCalledOnce()
})
