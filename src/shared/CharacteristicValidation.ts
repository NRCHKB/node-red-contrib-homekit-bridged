export interface ValueConstraints {
    format?: string
    minValue?: number
    maxValue?: number
    minStep?: number
    maxLen?: number
    maxDataLen?: number
    validValues?: readonly number[]
    validValueRanges?: readonly number[]
}

function canonicalBase64(value: string) {
    try {
        return btoa(atob(value)) === value
    } catch {
        return false
    }
}

const limits: Record<string, [number, number]> = {
    int: [-2147483648, 2147483647],
    uint8: [0, 255],
    uint16: [0, 65535],
    uint32: [0, 4294967295],
    uint64: [0, Number.MAX_SAFE_INTEGER],
    float: [-Infinity, Infinity],
}

export function matchesConstraints(p: ValueConstraints, value: unknown) {
    if (!p.format) return false
    if (p.format === 'bool') return typeof value === 'boolean'
    if (p.format === 'string')
        return typeof value === 'string' && value.length <= (p.maxLen ?? 64)
    if (p.format === 'data' || p.format === 'tlv8') {
        return (
            typeof value === 'string' &&
            value.length % 4 === 0 &&
            value.length <= (p.maxDataLen ?? 2097152) &&
            canonicalBase64(value)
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
