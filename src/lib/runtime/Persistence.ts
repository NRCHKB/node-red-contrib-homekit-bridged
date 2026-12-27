import { readFileSync } from 'node:fs'
import path from 'node:path'
import { HAPStorage } from '@homebridge/hap-nodejs'

// HAP caches its persistence files per process. Once a child relinquishes a
// host, refresh only that host's keys before it can run in the parent again.
// Public storage operations work with both supported HAP storage backends.
export function refreshHostPersistence(username: string, userDir: string) {
    const suffix = username.replace(/:/g, '')
    if (!/^[0-9A-F]{12}$/i.test(suffix))
        throw new Error('Invalid host persistence identifier')
    const entries = [
        'AccessoryInfo',
        'IdentifierCache',
        'ControllerStorage',
    ].map((prefix) => {
        const key = `${prefix}.${suffix}.json`
        try {
            return {
                key,
                value: JSON.parse(
                    readFileSync(
                        path.join(userDir, 'homekit-persist', key),
                        'utf8'
                    )
                ),
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                return { key, value: undefined }
            throw error
        }
    })
    const storage = HAPStorage.storage()
    for (const { key, value } of entries) {
        if (value === undefined) storage.removeItemSync(key)
        else storage.setItemSync(key, value)
    }
}
