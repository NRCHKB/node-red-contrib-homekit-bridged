import type { EveHistoryData } from './hap'
import { EveS2R1, EveS2R2, EveS2W1, EveS2W2 } from './hap'

// Eve History Protocol, little endian. Signature pairs are field ID and byte width.
// https://github.com/simont77/fakegato-history/wiki/Elgato-Eve-History-Protocol
export const epoch = 978307200
export const profiles = {
    weather: ['03010202020302', 'temp', 'humidity', 'pressure'],
    energy: ['040102020207020f03', 'power'],
    room: ['040102020204020f03', 'temp', 'humidity', 'ppm'],
    room2: ['070102020222022901250123022801', 'temp', 'humidity', 'voc'],
    door: ['010601', 'status'],
    motion: ['0213011c01', 'status'],
    switch: ['010e01', 'status'],
    aqua: ['031f012a082302', 'status', 'waterAmount'],
    thermo: [
        '0501021102100112011d01',
        'currentTemp',
        'setTemp',
        'valvePosition',
    ],
}
export type Profile = keyof typeof profiles
export type Reading = { time: number } & Record<string, number>
const word = (n: number, width = 2) => {
    const b = Buffer.alloc(width)
    b.writeUIntLE(n, 0, width)
    return b
}
const byte = (n: number) => word(n, 1)
const long = (n: number) => word(n, 4)
function frame(id: number, delta: number, ...data: Buffer[]) {
    const body = Buffer.concat([long(id), long(delta), ...data])
    return Buffer.concat([byte(body.length + 1), body])
}

export function encode(
    profile: Profile,
    row: Reading,
    id: number,
    base: number
) {
    const data = (mask: number, ...fields: Buffer[]) =>
        frame(id, row.time - base, byte(mask), ...fields)
    const temp = (value: number) => {
        const b = Buffer.alloc(2)
        b.writeInt16LE(Math.round(value * 100))
        return b
    }
    const humidity = () => word(Math.round(row.humidity * 100))
    switch (profile) {
        case 'weather': {
            const mask =
                ('temp' in row ? 1 : 0) |
                ('humidity' in row ? 2 : 0) |
                ('pressure' in row ? 4 : 0)
            return data(
                mask,
                ...(mask & 1 ? [temp(row.temp)] : []),
                ...(mask & 2 ? [humidity()] : []),
                ...(mask & 4 ? [word(Math.round(row.pressure * 10))] : [])
            )
        }
        case 'energy':
            return data(31, long(0), word(Math.round(row.power * 10)), long(0))
        case 'room':
            return data(
                15,
                temp(row.temp),
                humidity(),
                word(Math.round(row.ppm)),
                Buffer.alloc(3)
            )
        case 'room2':
            return data(
                127,
                temp(row.temp),
                humidity(),
                word(Math.round(row.voc)),
                Buffer.from('0054a80f01', 'hex')
            )
        case 'motion':
            return data(2, byte(row.status))
        case 'door':
        case 'switch':
            return data(1, byte(row.status))
        case 'thermo':
            return data(
                31,
                temp(row.currentTemp),
                temp(row.setTemp),
                byte(Math.round(row.valvePosition)),
                word(0)
            )
        case 'aqua':
            return row.status
                ? data(5, byte(1), word(3120))
                : data(
                      7,
                      byte(0),
                      long(Math.round(row.waterAmount)),
                      long(0),
                      word(3120)
                  )
    }
}

export function validate(profile: Profile, row: Reading, now: number) {
    if (
        !row ||
        !Number.isInteger(row.time) ||
        row.time < epoch ||
        row.time > now
    )
        throw Error('Expected Unix seconds between 2001 and now')
    const keys = profiles[profile].slice(1)
    if (profile === 'aqua' && row.status === 1) keys.pop()
    if (
        (profile === 'weather' && !keys.some((k) => k in row)) ||
        keys.some(
            (k) =>
                (profile !== 'weather' || k in row) && !Number.isFinite(row[k])
        ) ||
        Object.keys(row).some((k) => k !== 'time' && !keys.includes(k))
    )
        throw Error('Expected time and ' + keys.join(', '))
    if (
        ('status' in row && ![0, 1].includes(row.status)) ||
        Object.entries(row).some(
            ([k, v]) => v < 0 && !['temp', 'currentTemp', 'setTemp'].includes(k)
        ) ||
        row.humidity > 100 ||
        row.valvePosition > 100
    )
        throw Error('Value outside profile range')
    encode(profile, row, 1, row.time)
}

export function expose(
    service: EveHistoryData,
    profile: Profile,
    capacity: number,
    read: () => { rows: Reading[]; first: number; base?: number }
) {
    const signature = Buffer.from(profiles[profile][0], 'hex')
    const status = () => {
        const { rows, first, base = Math.floor(Date.now() / 1000) } = read()
        return Buffer.concat([
            long((rows.at(-1)?.time ?? base) - base),
            long(0),
            long(base - epoch),
            signature,
            word(rows.length + 1),
            word(capacity + 1),
            long(first),
            Buffer.from('000000000101', 'hex'),
        ]).toString('base64')
    }
    const info = service.getCharacteristic(EveS2R1).onGet(status)
    // Freeze each transfer so concurrent updates cannot shift the requested addresses.
    const transfers = new Map<unknown, () => string>()
    service.getCharacteristic(EveS2W1).onSet((value, _, connection) => {
        const req = Buffer.from(String(value), 'base64')
        if (req.length < 6) throw Error('Short Eve address')
        const { rows, first, base = Math.floor(Date.now() / 1000) } = read()
        let cursor = Math.max(first, req.readUInt32LE(2))
        if (transfers.size >= 8) transfers.delete(transfers.keys().next().value)
        transfers.set(connection, () => {
            const batch: Buffer[] = []
            while (cursor <= first + rows.length && batch.length < 11) {
                batch.push(
                    cursor === first
                        ? frame(
                              first,
                              1,
                              byte(129),
                              long(base - epoch),
                              Buffer.alloc(7)
                          )
                        : encode(
                              profile,
                              rows[cursor - first - 1],
                              cursor,
                              base
                          )
                )
                cursor++
            }
            if (!batch.length) transfers.delete(connection)
            return batch.length
                ? Buffer.concat(batch).toString('base64')
                : 'AA=='
        })
    })
    service
        .getCharacteristic(EveS2R2)
        .onGet((_, connection) => transfers.get(connection)?.() ?? 'AA==')
    // The host clock is authoritative.
    service.getCharacteristic(EveS2W2).onSet(() => {})
    return (invalidate = false) => {
        if (invalidate) transfers.clear()
        info.updateValue(status())
    }
}
