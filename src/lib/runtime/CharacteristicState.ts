import {
    Characteristic,
    type CharacteristicValue,
    HAPStatus,
    HapStatusError,
    Perms,
    type Service,
} from '@homebridge/hap-nodejs'
import type HAPServiceNodeType from '../types/HAPServiceNodeType'
import { type Snapshot, type StateUpdate, valueStore } from './ValueStore'

export type StateChannel = {
    saved?: Snapshot
    send: (update: StateUpdate) => void
}
export type Policy = { startup?: string; defaultValue?: CharacteristicValue }
type Live = { signature: string; waiting: boolean }
const initialized = new WeakMap<Characteristic, Live>()
const captures = new WeakMap<Characteristic, (value: unknown) => void>()
const limits: Record<string, [number, number]> = {
    int: [-2147483648, 2147483647],
    uint8: [0, 255],
    uint16: [0, 65535],
    uint32: [0, 4294967295],
    uint64: [0, Number.MAX_SAFE_INTEGER],
    float: [-Infinity, Infinity],
}

export function validValue(
    c: Characteristic,
    value: unknown
): value is CharacteristicValue {
    const p = c.props
    if (p.format === 'bool') return typeof value === 'boolean'
    if (p.format === 'string')
        return typeof value === 'string' && value.length <= (p.maxLen ?? 64)
    if (p.format === 'data' || p.format === 'tlv8') {
        return (
            typeof value === 'string' &&
            value.length % 4 === 0 &&
            value.length <= (p.maxDataLen ?? 2097152) &&
            Buffer.from(value, 'base64').toString('base64') === value
        )
    }
    if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        !Object.hasOwn(limits, p.format)
    )
        return false
    const [min, max] = limits[p.format]
    if (p.format !== 'float' && !Number.isSafeInteger(value)) return false
    if (
        value < min ||
        value > max ||
        value < (p.minValue ?? min) ||
        value > (p.maxValue ?? max)
    )
        return false
    if (p.validValues && !p.validValues.includes(value)) return false
    if (
        p.validValueRanges &&
        (value < p.validValueRanges[0] || value > p.validValueRanges[1])
    )
        return false
    if (p.minStep) {
        const units = (value - (p.minValue ?? 0)) / p.minStep
        if (Math.abs(units - Math.round(units)) > 1e-7) return false
    }
    return true
}

export function eventOnly(uuid: string) {
    return (
        uuid === Characteristic.ProgrammableSwitchEvent.UUID ||
        uuid === Characteristic.ButtonEvent.UUID
    )
}

export function managed(c: Characteristic) {
    return initialized.has(c)
}
export function waiting(c: Characteristic) {
    return initialized.get(c)?.waiting
}
export function unavailable() {
    return new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)
}
export function capture(c: Characteristic, value: unknown) {
    captures.get(c)?.(value)
}

// HAP supports a completion callback at runtime but omits it from its declarations.
export function writeInput(
    c: Characteristic,
    value: CharacteristicValue,
    context: unknown,
    done: (error: unknown) => void
) {
    const set = c.setValue.bind(c) as (
        value: CharacteristicValue,
        done: (error: unknown) => void,
        context: unknown
    ) => void
    set(value, done, context ?? undefined)
}

// Only completed Node-RED writes open the read gate, including equal writes (no CHANGE).
export function acceptInput(
    c: Characteristic,
    value: unknown,
    context: unknown,
    done?: (error: unknown) => void
) {
    const live = initialized.get(c)
    if (!live?.waiting) return false
    if (c.props.format === 'bool' && (value === 0 || value === 1))
        value = !!value
    if (!validValue(c, value)) {
        done?.(Error('Invalid input for ' + c.displayName))
        return true
    }
    writeInput(c, value, context, (error) => {
        if (error == null) live.waiting = false
        done?.(error)
    })
    return true
}

export function configureState(
    node: HAPServiceNodeType,
    service: Service,
    policies: Map<Characteristic, Policy>,
    validConfig: boolean
) {
    const channel = node.stateChannel
    const store = channel
        ? undefined
        : valueStore(
              node.RED,
              Array.from(policies.values()).some(
                  (p) => p?.startup === 'restore'
              )
          )
    if (!policies.size && !store?.get(node.id) && !channel?.saved) {
        for (const c of service.characteristics) {
            initialized.delete(c)
            captures.delete(c)
        }
        return
    }
    const identity = JSON.stringify([
        node.hostNode?.id,
        node.accessory?.UUID,
        service.UUID,
        service.subtype,
    ])
    const saved = channel?.saved ?? store?.get(node.id)
    const send = (update: StateUpdate) =>
        channel ? channel.send(update) : store?.apply(node.id, update)
    const keys: string[] = []
    const defaults: StateUpdate[] = []
    let clean = validConfig
    for (const c of service.characteristics) {
        const policy = policies.get(c)
        captures.delete(c)
        const previous = initialized.get(c)
        initialized.delete(c)
        if (policy === undefined) continue
        const mode = policy?.startup ?? 'normal'
        const fallback = policy?.defaultValue
        if (
            !policy ||
            typeof policy !== 'object' ||
            Array.isArray(policy) ||
            !['normal', 'wait', 'restore', 'default'].includes(mode) ||
            ((mode === 'default' || fallback !== undefined) &&
                !validValue(c, fallback)) ||
            (mode !== 'normal' && (eventOnly(c.UUID) || c.props.transient))
        ) {
            node.warn(
                'Ignoring invalid or non-cacheable startup policy for ' +
                    c.displayName
            )
            clean = false
            continue
        }
        if (mode === 'normal') continue
        if (
            c.props.sensitive ||
            !c.props.perms.includes(Perms.PAIRED_READ) ||
            /Motion|Occupancy|Identify|Hold Position|Camera|Pairing/i.test(
                c.displayName
            )
        )
            node.warn(
                'Check startup policy for ' +
                    c.displayName +
                    ' (potentially stale, sensitive or command data)'
            )
        const signature = JSON.stringify([identity, mode, fallback])
        const reuse =
            previous?.signature === signature &&
            (previous.waiting || validValue(c, c.value))
        initialized.set(
            c,
            reuse ? previous : { signature, waiting: mode === 'wait' }
        )
        if (mode === 'restore') {
            const value =
                saved?.identity === identity ? saved.values[c.UUID] : undefined
            if (value !== undefined && !validValue(c, value))
                node.warn(
                    'Discarding incompatible saved value for ' + c.displayName
                )
            if (!reuse) {
                if (validValue(c, value)) c.value = value
                else if (fallback !== undefined) c.value = fallback
            }
            if (validValue(c, value)) keys.push(c.UUID)
            if (
                (reuse || fallback !== undefined) &&
                validValue(c, c.value) &&
                c.value !== value
            )
                defaults.push({ identity, key: c.UUID, value: c.value })
            let last =
                c.value === value || fallback !== undefined
                    ? c.value
                    : undefined
            captures.set(c, (next) => {
                if (last !== next && validValue(c, next)) {
                    last = next
                    send({ identity, key: c.UUID, value: next })
                }
            })
        } else if (!reuse && mode === 'default' && fallback !== undefined)
            c.value = fallback
    }
    if (clean && saved) {
        send({ identity, keys })
        void store?.flush()
    }
    for (const update of defaults) send(update)
}
