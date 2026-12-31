import { Accessory, Bridge } from '@homebridge/hap-nodejs'
import { loggerSetup } from '@nrchkb/logger'
import helper from 'node-red-node-test-helper'
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { configureNodeRedTestSettings } from './vitest-helper'
export const waitForService = async (
    node: { service?: unknown },
    timeoutMs = 5000
) => {
    const started = Date.now()

    while (!node.service) {
        if (Date.now() - started > timeoutMs) {
            throw new Error('Timed out waiting for service setup')
        }

        await new Promise((resolve) => setTimeout(resolve, 25))
    }
}

loggerSetup({
    debugEnabled: false,
    errorEnabled: true,
    traceEnabled: false,
})

const stubPublication = () => {
    vi.spyOn(Bridge.prototype, 'publish').mockImplementation(function () {
        return true as never
    })
    vi.spyOn(Bridge.prototype, 'unpublish').mockResolvedValue(undefined)
    vi.spyOn(Accessory.prototype, 'publish').mockImplementation(function () {
        return true as never
    })
    vi.spyOn(Accessory.prototype, 'unpublish').mockResolvedValue(undefined)
}

export function setupServiceSuite() {
    let cleanupUserDir: (() => void) | undefined

    beforeAll(async () => {
        cleanupUserDir = configureNodeRedTestSettings()
        await helper.startServer()
    })

    afterAll(async () => {
        await helper.stopServer()
        cleanupUserDir?.()
    })

    beforeEach(() => {
        vi.stubEnv('NRCHKB_EXPERIMENTAL', 'true')
        stubPublication()
    })

    afterEach(async () => {
        await helper.unload()
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
    })
}
