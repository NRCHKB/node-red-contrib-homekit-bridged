import type { Service } from '@homebridge/hap-nodejs'
import { releaseCameraController } from '../camera/CameraControl'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import type { scopedLogger } from '../utils/LogUtils'
import { valueStore } from './ValueStore'

export function removeCharacteristicListeners(
    node: HAPServiceNodeType,
    service?: Service
) {
    const characteristics =
        service?.characteristics.concat(service.optionalCharacteristics) ?? []
    for (const characteristic of characteristics) {
        if (node.onCharacteristicGet) {
            characteristic.removeListener('get', node.onCharacteristicGet)
        }
        if (node.onCharacteristicSet) {
            characteristic.removeListener('set', node.onCharacteristicSet)
        }
        if (node.onCharacteristicChange) {
            characteristic.removeListener('change', node.onCharacteristicChange)
        }
    }
}

type CleanupHooks = {
    detach?: (removed: boolean) => Promise<unknown> | undefined
    servicesChanged?: () => void
}

export function createServiceCloseHandler(
    node: HAPServiceNodeType,
    log: ReturnType<typeof scopedLogger>,
    removeAdaptiveLightingController: () => void,
    hooks: CleanupHooks = {}
) {
    return async (removed: boolean, done: () => void) => {
        const store = node.stateChannel ? undefined : valueStore(node.RED)
        if (removed) store?.remove(node.id)
        const flushed = store?.flush()
        const detached = hooks.detach?.(removed)
        if (detached) await detached

        if (node.waitForParentTimer) {
            clearTimeout(node.waitForParentTimer)
            node.waitForParentTimer = undefined
        }

        Object.values(node.publishTimers).forEach((timer) => {
            clearTimeout(timer)
        })
        node.publishTimers = {}
        removeCharacteristicListeners(node, node.service)

        if (node.config.isParent && node.accessory && node.onIdentify) {
            // remove identify listener to prevent errors with undefined values
            node.accessory.removeListener('identify', node.onIdentify)
        }

        try {
            if (node.cameraController)
                await releaseCameraController(node, removed)
            if (removed && node.accessory) {
                // This node has been deleted
                removeAdaptiveLightingController()

                if (node.config.isParent) {
                    // remove accessory from the bridge
                    node.hostNode.host.removeBridgedAccessories([
                        node.accessory,
                    ])
                    await node.accessory.destroy()
                } else if (node.service && node.parentService) {
                    // only remove the service if it is not a parent
                    node.accessory.removeService(node.service)
                    hooks.servicesChanged?.()
                    node.parentService.removeLinkedService(node.service)
                }
            }
        } catch (error) {
            log.error(`Service cleanup failed: ${error}`)
        } finally {
            // Clean up any pending status timeouts
            node.nodeStatusUtils.cleanup()

            if (flushed) await flushed
            done()
        }
    }
}
