import type { NodeAPI } from 'node-red'
import { scopedLoggerForLevel } from '../utils/LogUtils'
export type ApiContext = {
    RED: NodeAPI
    readonly log: ReturnType<typeof scopedLoggerForLevel>
    version: string
}
export const routeParameter = (
    value: string | string[] | undefined
): string | undefined => (typeof value === 'string' ? value : undefined)
