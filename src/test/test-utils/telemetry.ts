import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { NodeAPI } from 'node-red'
import { afterEach, beforeEach, vi } from 'vitest'
export const createMockRED = (
    nodes: Array<Record<string, unknown>> = [],
    version = '5.0.0'
) =>
    ({
        version: () => version,
        nodes: {
            eachNode: (visit: (node: Record<string, unknown>) => void) => {
                for (const node of nodes) visit(node)
            },
        },
        settings: {
            userDir: '',
        },
    }) as unknown as NodeAPI

export function useTelemetryDirectory() {
    let tempDir: string

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nrchkb-telemetry-'))
    })

    afterEach(() => {
        vi.useRealTimers()
        fs.rmSync(tempDir, { recursive: true, force: true })
    })

    return () => tempDir
}
