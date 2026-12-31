import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

// Each owner serializes its writes. Rename within one directory so readers
// never observe a partially written snapshot.
const privateFile = { mode: 0o600 }
export async function writeJson(file: string, data: object) {
    const temp = file + '.tmp'
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(temp, JSON.stringify(data), privateFile)
    await rename(temp, file)
}

// Consent must be durable before the API acknowledges a revision.
export function writeJsonSync(file: string, data: object) {
    const temp = file + '.tmp'
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', privateFile)
    renameSync(temp, file)
}
