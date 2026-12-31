import * as fs from 'node:fs'
import * as os from 'node:os'
import type express from 'express'
import type { NodeAPI } from 'node-red'
import { registerCharacteristics } from './api/Characteristics'
import { registerPairing } from './api/Pairing'
import { registerPlugins } from './api/Plugins'
import { registerServices } from './api/Services'
import { registerTelemetry } from './api/Telemetry'
import { registerUnifi } from './api/Unifi'
import { registerCleanup } from './runtime/ValueStore'
import { scopedLoggerForLevel } from './utils/LogUtils'

const version = require('../../package.json').version.trim()

type AdvertiserRecommendation = {
    caveats: string[]
    detected: {
        avahiAvailable: boolean
        container: boolean
        dbusAvailable: boolean
        platform: NodeJS.Platform
        resolvedAvailable: boolean
    }
    reason: string
    recommended: 'avahi' | 'ciao' | 'resolved' | 'bonjour-hap'
    title: string
}

const buildAPI = (RED: NodeAPI) => {
    let log = scopedLoggerForLevel('NRCHKB', 'API')
    const setLogLevel = (level?: string) => {
        log = scopedLoggerForLevel('NRCHKB', 'API', undefined, undefined, level)
        telemetry?.setLogLevel(level)
    }
    let telemetry: ReturnType<typeof registerTelemetry> | undefined
    const pathExists = (path: string) => {
        try {
            return fs.existsSync(path)
        } catch (_error) {
            return false
        }
    }

    const detectAdvertiserRecommendation = (): AdvertiserRecommendation => {
        const platform = os.platform()
        const container =
            pathExists('/.dockerenv') ||
            pathExists('/run/.containerenv') ||
            process.env.container !== undefined ||
            process.env.KUBERNETES_SERVICE_HOST !== undefined
        const dbusAvailable =
            pathExists('/run/dbus/system_bus_socket') ||
            pathExists('/var/run/dbus/system_bus_socket')
        const avahiAvailable =
            dbusAvailable &&
            (pathExists('/run/avahi-daemon/socket') ||
                pathExists('/var/run/avahi-daemon/socket'))
        const resolvedAvailable =
            dbusAvailable &&
            (pathExists('/run/systemd/resolve') ||
                pathExists('/run/systemd/resolve/io.systemd.Resolve'))

        const caveats: string[] = []

        if (platform === 'linux') {
            if (avahiAvailable) {
                if (container) {
                    caveats.push(
                        'Container detected. HomeKit discovery still depends on host networking and multicast visibility.'
                    )
                }

                return {
                    caveats,
                    detected: {
                        avahiAvailable,
                        container,
                        dbusAvailable,
                        platform,
                        resolvedAvailable,
                    },
                    reason: 'Linux host with Avahi and D-Bus available.',
                    recommended: 'avahi',
                    title: 'AVAHI recommended',
                }
            }

            if (container) {
                caveats.push(
                    'Container detected without usable host Avahi. Docker bridge networking can prevent mDNS discovery even with the recommended advertiser.'
                )
            } else if (resolvedAvailable) {
                caveats.push(
                    'systemd-resolved mDNS appears available, but RESOLVED is an advanced experimental choice. CIAO is safer unless you intentionally manage mDNS through systemd-resolved.'
                )
            } else {
                caveats.push(
                    'Install and run avahi-daemon with D-Bus if you prefer the Linux-native advertiser.'
                )
            }

            return {
                caveats,
                detected: {
                    avahiAvailable,
                    container,
                    dbusAvailable,
                    platform,
                    resolvedAvailable,
                },
                reason: container
                    ? 'Linux container without usable host Avahi detected.'
                    : 'Linux host without usable Avahi detected.',
                recommended: 'ciao',
                title: 'CIAO recommended',
            }
        }

        if (platform === 'darwin' || platform === 'win32') {
            return {
                caveats,
                detected: {
                    avahiAvailable,
                    container,
                    dbusAvailable,
                    platform,
                    resolvedAvailable,
                },
                reason:
                    platform === 'darwin'
                        ? 'macOS host detected.'
                        : 'Windows host detected.',
                recommended: 'ciao',
                title: 'CIAO recommended',
            }
        }

        caveats.push(
            'Host platform is uncommon for HomeKit. Verify multicast and mDNS behavior on this system.'
        )

        return {
            caveats,
            detected: {
                avahiAvailable,
                container,
                dbusAvailable,
                platform,
                resolvedAvailable,
            },
            reason: `Unsupported or uncommon host platform: ${platform}.`,
            recommended: 'ciao',
            title: 'CIAO recommended',
        }
    }

    const stringifyVersion = (version: string) => {
        const releaseVersionRegex = /(\d+)\.(\d+)\.(\d+)/
        const devVersionRegex = /(\d+)\.(\d+)\.(\d+)-dev\.(\d+)/

        const releaseVersionFound = releaseVersionRegex.test(version)
        const devVersionFound = devVersionRegex.test(version)

        let xyzVersion = '0.0.0'

        if (devVersionFound) {
            try {
                const match = devVersionRegex.exec(version)

                if (match) {
                    xyzVersion = `0.${match[1]}${match[2]}${match[3]}.${match[4]}`
                } else {
                    log.debug('Could not match dev version')
                }
            } catch (e) {
                log.error(e as any)
            }
        } else if (releaseVersionFound) {
            try {
                const match = releaseVersionRegex.exec(version)

                if (match) {
                    xyzVersion = match[0]
                } else {
                    log.debug('Could not match release version')
                }
            } catch (e) {
                log.error(e as any)
            }
        } else {
            log.debug('Bad version format')
            xyzVersion = '0.0.0'
        }

        return xyzVersion
    }

    // NRCHKB Info API
    const _initNRCHKBInfoAPI = () => {
        log.debug('Initialize NRCHKB Info API')

        log.debug(`Running version: ${version}`)

        const xyzVersion = stringifyVersion(version)

        log.debug(`Evaluated as: ${xyzVersion}`)

        const experimental = process.env.NRCHKB_EXPERIMENTAL === 'true'

        log.debug(`Running experimental: ${experimental}`)

        // Retrieve NRCHKB version
        RED.httpAdmin.get(
            '/nrchkb/info',
            RED.auth.needsPermission('nrchkb.read'),
            (_req: express.Request, res: express.Response) => {
                res.setHeader('Content-Type', 'application/json')
                res.json({
                    version: xyzVersion,
                    experimental,
                })
            }
        )
    }

    const _initAdvertiserRecommendationAPI = () => {
        log.debug('Initialize Advertiser Recommendation API')

        RED.httpAdmin.get(
            '/nrchkb/advertiser/recommendation',
            RED.auth.needsPermission('nrchkb.read'),
            (_req: express.Request, res: express.Response) => {
                res.setHeader('Content-Type', 'application/json')
                res.json(detectAdvertiserRecommendation())
            }
        )
    }

    const init = () => {
        registerCleanup(RED)
        const context = {
            RED,
            version,
            get log() {
                return log
            },
        }
        registerServices(context)
        registerPlugins(context)
        registerUnifi(context)
        _initNRCHKBInfoAPI()
        _initAdvertiserRecommendationAPI()
        registerPairing(context)
        telemetry = registerTelemetry(context)

        registerCharacteristics(context).catch((error) => {
            log.error(
                `Custom characteristic API initialization failed: ${error}`
            )
        })
    }

    return {
        detectAdvertiserRecommendation,
        init,
        setLogLevel,
        stringifyVersion,
    }
}

export = buildAPI
