import * as path from 'node:path'
import { HAPStorage } from '@homebridge/hap-nodejs'
import { logger, loggerSetup } from '@nrchkb/logger'
import type { Node, NodeAPI, NodeDef } from 'node-red'
import semver from 'semver'
import { refreshChildHosts } from '../lib/runtime/ChildHost'
import { Storage } from '../lib/Storage'
import { scopedLoggerForLevel, setDefaultLogLevel } from '../lib/utils/LogUtils'

loggerSetup({ timestampEnabled: 'NRCHKB' })
const log = logger('NRCHKB')

if (process.env.NRCHKB_EXPERIMENTAL === 'true') {
    log.error('Experimental features enabled')
}

module.exports = (RED: NodeAPI) => {
    let log = logger('NRCHKB')
    const minimalNodeVersion = '22.20.0'
    const nodeVersion = process.version

    if (!semver.gte(nodeVersion, minimalNodeVersion)) {
        throw RangeError(
            `Node.js version requirement not met. Required >=${minimalNodeVersion}. Installed ${nodeVersion}`
        )
    }

    log.debug(
        `Node.js version requirement met. Required >=${minimalNodeVersion}. Installed ${nodeVersion}`
    )

    let rootFolder: string

    // Initialize our storage system
    if (RED.settings.available() && RED.settings.userDir) {
        log.debug('RED settings available')
        rootFolder = RED.settings.userDir
    } else {
        log.error('RED settings not available')
        rootFolder = path.join(require('node:os').homedir(), '.node-red')
    }

    const hapStoragePath = path.resolve(rootFolder, 'homekit-persist')

    try {
        HAPStorage.setCustomStoragePath(hapStoragePath)
        log.debug(`HAPStorage path set to ${hapStoragePath}`)
    } catch (error: any) {
        log.debug('HAPStorage already initialized')
        log.error('node-red restart highly recommended')
        log.trace(error)
    }

    const API = require('../lib/api')(RED)
    const logLevels = new Map<Node, string | undefined>()
    const refreshLogLevel = () => {
        // The most recently deployed NRCHKB node controls shared core/API logs.
        const level = Array.from(logLevels.values()).at(-1)
        setDefaultLogLevel(level)
        log = scopedLoggerForLevel(
            'NRCHKB',
            undefined,
            undefined,
            undefined,
            level
        )
        API.setLogLevel(level)
        refreshChildHosts(RED)
    }

    const initialization = Storage.init(rootFolder, 'nrchkb').then(() => {
        log.debug(`nrchkb storage path set to ${Storage.storagePath()}`)
        API.init()
    })

    log.debug('Registering nrchkb type')

    RED.nodes.registerType(
        'nrchkb',
        function (this: Node, config: NodeDef & { logLevel?: string }) {
            RED.nodes.createNode(this, config)
            logLevels.set(this, config.logLevel)
            refreshLogLevel()
            this.on('close', () => {
                logLevels.delete(this)
                refreshLogLevel()
            })
        }
    )

    return initialization
}
