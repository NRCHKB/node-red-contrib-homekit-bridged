import {
    Accessory,
    Bridge,
    type Categories,
    Characteristic,
    MDNSAdvertiser,
    Service,
    uuid,
} from '@homebridge/hap-nodejs'
import type { NodeAPI } from 'node-red'
import { SemVer } from 'semver'
import semver from 'semver/preload'
import NRCHKBError from './NRCHKBError'
import { normalizePinCode } from './PinCode'
import { ChildHost } from './runtime/ChildHost'
import type HAPHostConfigType from './types/HAPHostConfigType'
import type HAPHostNodeType from './types/HAPHostNodeType'
import HostType from './types/HostType'
import HapCategories from './types/hap-nodejs/HapCategories'
import { scopedLoggerForLevel } from './utils/LogUtils'

module.exports = (RED: NodeAPI, hostType: HostType) => {
    const normalizePort = (port: HAPHostConfigType['port']): number => {
        if (port === undefined || port === null || port === '') {
            return 0
        }

        const normalizedPort = Number(port)
        return Number.isNaN(normalizedPort) ? 0 : normalizedPort
    }

    const init = function (this: HAPHostNodeType, config: HAPHostConfigType) {
        const log = scopedLoggerForLevel(
            'NRCHKB',
            'HAPHostNode',
            config.bridgeName,
            this,
            config.logLevel
        )

        this.hostType = hostType
        RED.nodes.createNode(this, config)

        this.config = config
        this.name = config.bridgeName

        if (!hostNameValidator(config.bridgeName)) {
            log.error('Host name is incorrect', false)
            return new NRCHKBError('Host name is incorrect')
        }

        if (semver.parse(config.firmwareRev) == null) {
            config.firmwareRev = new SemVer('0.0.0')
        }

        if (!config.bind?.length && config.customMdnsConfig) {
            log.error(
                'Custom mDNS configuration is deprecated and ignored by HAP-NodeJS 2.x. Use Bind and Advertiser instead.'
            )
        }

        this.accessoryCategory = (this.hostType == HostType.BRIDGE
            ? HapCategories.BRIDGE
            : this.config.accessoryCategory) as unknown as Categories

        this.published = false
        this.paired = false
        this.adaptiveLightingControllers = new Map()

        try {
            this.bridgeUsername = macify(this.id)
        } catch (error: any) {
            log.error(error)
            return error
        }

        const hostUUID = uuid.generate(this.id)

        const hostTypeName =
            this.hostType == HostType.BRIDGE ? 'Bridge' : 'Standalone Accessory'

        log.debug(`Creating ${hostTypeName} with UUID ${hostUUID}`)

        if (this.hostType == HostType.BRIDGE) {
            this.host = new Bridge(this.name, hostUUID)
        } else {
            this.host = new Accessory(this.name, hostUUID)
        }

        if (config.separateProcess === true) {
            this.childProcess = new ChildHost(this, RED)
            this.publish = () => this.published
            this.on('close', (removed: boolean, done: () => void) => {
                this.childProcess!.close(removed).then(
                    () => done(),
                    (error) => {
                        this.error(`Child host shutdown failed: ${error}`)
                        done()
                    }
                )
            })
            return undefined
        }

        this.publish = () => {
            if (this.hostType == HostType.BRIDGE) {
                log.debug(
                    `Publishing ${hostTypeName} with pin code ${this.config.pinCode} and ${this.host.bridgedAccessories.length} accessories`
                )
            } else {
                log.debug(
                    `Publishing ${hostTypeName} with pin code ${this.config.pinCode}`
                )
            }

            const port = normalizePort(this.config.port)

            if (port === 1880) {
                log.error(
                    `Cannot publish on ${hostTypeName} port 1880 as it is reserved for node-red`
                )
                this.published = false
                return false
            }

            let bind: string | string[] | undefined
            if (this.config.bind?.length && this.config.bindType) {
                if (this.config.bindType === 'str') {
                    bind = this.config.bind
                } else if (this.config.bindType === 'json') {
                    try {
                        bind = JSON.parse(this.config.bind)
                    } catch (error) {
                        log.error(`Invalid bind JSON: ${error}`)
                        this.published = false
                        return false
                    }
                }
            }

            try {
                const pinCode = normalizePinCode(this.config.pinCode)

                const publishing = this.host.publish(
                    {
                        username: this.bridgeUsername,
                        port,
                        pincode: `${pinCode.slice(0, 3)}-${pinCode.slice(3, 5)}-${pinCode.slice(5)}`,
                        category: this.accessoryCategory,
                        bind,
                        advertiser:
                            this.config.advertiser ?? MDNSAdvertiser.BONJOUR,
                    },
                    this.config.allowInsecureRequest
                )
                Promise.resolve(publishing).catch((error) => {
                    this.published = false
                    log.error(`Publication failed: ${error}`)
                })
            } catch (error) {
                this.published = false
                log.error(`Publication failed: ${error}`)
                return false
            }

            this.published = true
            this.paired = !!(
                this.host as unknown as {
                    _accessoryInfo?: { paired: () => boolean }
                }
            )._accessoryInfo?.paired()

            return true
        }

        this.on('close', async (removed: any, done: () => any) => {
            this.nrchkbClosing = true
            try {
                if (removed) {
                    log.debug('This node has been deleted')
                    await this.host.destroy()
                } else {
                    log.debug('This node is being restarted')
                    await this.host.unpublish()
                }
            } catch (error) {
                log.error(`Host cleanup failed: ${error}`)
            } finally {
                // The restarted host is replaced by a new Bridge/Accessory with the same
                // username, while the old accessories stay in memory. Their Adaptive
                // Lighting controllers would keep running and, at the end of their
                // transition curve, overwrite the shared ControllerStorage file with
                // stale data. Stop them only after unpublish, so HomeKit controllers are
                // not notified that the transition was disabled.
                this.adaptiveLightingControllers.forEach((controller) => {
                    try {
                        controller.setupStateChangeDelegate(undefined)
                        controller.disableAdaptiveLighting()
                    } catch (error) {
                        log.debug(
                            `Failed to dispose Adaptive Lighting controller due to ${error}`
                        )
                    }
                })
                this.adaptiveLightingControllers.clear()

                if (!removed && this.host.controllerStorage.loaded) {
                    // Settle pending controller data before the replacement host
                    // can load it. HAP saves these records asynchronously.
                    try {
                        await this.host.controllerStorage.save()
                    } catch (error) {
                        log.error(
                            `Failed to save controller storage due to ${error}`
                        )
                    }
                }

                this.published = false
                this.paired = false

                done()
            }
        })

        this.host.on('identify', (paired: any, callback: () => any) => {
            if (paired) {
                log.debug(`Identify called on paired ${hostTypeName}`)
            } else {
                log.debug(`Identify called on unpaired ${hostTypeName}`)
            }

            callback()
        })

        this.host.on('paired', () => {
            this.paired = true
        })

        this.host.on('unpaired', () => {
            this.paired = false
        })

        // Service.AccessoryInformation created on Host creation
        const accessoryInformationService =
            this.host.getService(Service.AccessoryInformation) ||
            this.host.addService(Service.AccessoryInformation)

        accessoryInformationService
            .setCharacteristic(
                Characteristic.Manufacturer,
                this.config.manufacturer
            )
            .setCharacteristic(
                Characteristic.SerialNumber,
                this.config.serialNo
            )
            .setCharacteristic(Characteristic.Model, this.config.model)
            .setCharacteristic(
                Characteristic.FirmwareRevision,
                this.config.firmwareRev?.toString()
            )
            .setCharacteristic(
                Characteristic.HardwareRevision,
                this.config.hardwareRev?.toString()
            )
            .setCharacteristic(
                Characteristic.SoftwareRevision,
                this.config.softwareRev?.toString()
            )
    }

    const macify = (nodeId: string): string => {
        if (nodeId) {
            const noDecimalStr = nodeId.replace(/\./g, '')
            const paddedStr = noDecimalStr.padEnd(12, '0')

            const match = paddedStr.match(/.{1,2}/g)

            if (match) {
                return match.join(':').slice(0, 17).toUpperCase()
            } else {
                throw new NRCHKBError(
                    `match failed in macify process for padded string ${paddedStr}`
                )
            }
        } else {
            throw new NRCHKBError('nodeId cannot be empty in macify process')
        }
    }

    const hostNameValidator = (hostName: string) =>
        hostName ? /^[^.]{1,64}$/.test(hostName) : false

    return {
        init,
        macify,
    }
}
