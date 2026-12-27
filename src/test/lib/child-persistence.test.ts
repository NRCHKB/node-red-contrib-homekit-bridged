import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HAPStorage } from '@homebridge/hap-nodejs'
import { afterAll, describe, expect, it } from 'vitest'

const {
    refreshHostPersistence,
} = require('../../../build/lib/runtime/Persistence')
const directory = mkdtempSync(path.join(os.tmpdir(), 'nrchkb-host-cache-'))
const persist = path.join(directory, 'homekit-persist')
HAPStorage.setCustomStoragePath(persist)
afterAll(() => rmSync(directory, { force: true, recursive: true }))

describe('host persistence ownership transfer', () => {
    it('refreshes pairing and controller records changed by a child without altering another host', () => {
        const storage = HAPStorage.storage()
        const key = 'AccessoryInfo.AABBCCDDEEFF.json'
        storage.setItemSync(key, { pairedClients: { old: 'old-key' } })
        storage.setItemSync('AccessoryInfo.112233445566.json', {
            otherHost: true,
        })
        const current = { pairedClients: { current: 'current-key' } }
        writeFileSync(path.join(persist, key), JSON.stringify(current))
        refreshHostPersistence('AA:BB:CC:DD:EE:FF', directory)
        expect(storage.getItem(key)).toEqual(current)
        expect(
            JSON.parse(readFileSync(path.join(persist, key), 'utf8'))
        ).toEqual(current)
        expect(storage.getItem('AccessoryInfo.112233445566.json')).toEqual({
            otherHost: true,
        })
    })

    it('does not resurrect a pairing deleted in the child', () => {
        const storage = HAPStorage.storage()
        const key = 'AccessoryInfo.AABBCCDDEEFF.json'
        storage.setItemSync(key, { pairedClients: { removed: 'key' } })
        rmSync(path.join(persist, key))
        refreshHostPersistence('AA:BB:CC:DD:EE:FF', directory)
        expect(storage.getItem(key)).toBeUndefined()
    })

    it('rejects malformed disk data before refreshing any host cache entries', () => {
        const storage = HAPStorage.storage()
        storage.setItemSync('AccessoryInfo.AABBCCDDEEFF.json', { cached: true })
        writeFileSync(
            path.join(persist, 'ControllerStorage.AABBCCDDEEFF.json'),
            '{bad'
        )
        expect(() =>
            refreshHostPersistence('AA:BB:CC:DD:EE:FF', directory)
        ).toThrow()
        expect(storage.getItem('AccessoryInfo.AABBCCDDEEFF.json')).toEqual({
            cached: true,
        })
    })
})
