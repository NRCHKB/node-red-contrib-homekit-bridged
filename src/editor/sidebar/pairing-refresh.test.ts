import { expect, it, vi } from 'vitest'
import { pairingRefresh } from './pairing-refresh'

it.each([true, false])(
    'discards late results after a refresh with hosts=%s',
    async (hasHosts) => {
        let resolve!: (state: string) => void
        const first = new Promise<string>((done) => {
            resolve = done
        })
        const render = vi.fn()
        const refresh = pairingRefresh(
            (id: string) => (id === 'a' ? first : Promise.resolve('paired')),
            render
        )
        const old = refresh(['a'])
        await refresh(hasHosts ? ['b'] : [])
        resolve('available')
        await old
        expect(render).toHaveBeenCalledTimes(1)
        expect(render.mock.calls[0][0]).toEqual(
            hasHosts ? [{ hostNode: 'b', hostState: 'paired' }] : []
        )
    }
)
