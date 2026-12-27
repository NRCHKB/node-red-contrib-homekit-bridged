import type {
    Accessory,
    AdaptiveLightingController,
    Categories,
} from '@homebridge/hap-nodejs'
import type { ChildHost } from '../runtime/ChildHost'
import type HAPHostConfigType from './HAPHostConfigType'
import type HostType from './HostType'
import type NodeType from './NodeType'

type HAPHostNodeType = NodeType & {
    config: HAPHostConfigType
    accessoryCategory: Categories
    published: boolean
    bridgeUsername: string
    paired: boolean
    nrchkbClosing?: boolean
    publish: () => boolean
    hostType: HostType
    host: Accessory
    childProcess?: ChildHost
    // Adaptive Lighting controllers of this host, by service node id
    adaptiveLightingControllers: Map<string, AdaptiveLightingController>
}

export default HAPHostNodeType
