import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import helper from 'node-red-node-test-helper'
import { describe, expect, it } from 'vitest'
import { setupServiceSuite, waitForService } from '../test-utils/service-suite'
import { getServiceNode, withTestStorage } from '../test-utils/vitest-helper'

const homekitBridgeNode = require('../../../build/nodes/bridge')
const nrchkb = withTestStorage(require('../../../build/nodes/nrchkb'))
const homekitService2Node = require('../../../build/nodes/service2')

import type { TestFlowNode } from '../test-utils/vitest-helper'

describe('Bundled examples', () => {
    setupServiceSuite()
    const examples = readdirSync('examples', {
        recursive: true,
        encoding: 'utf8',
    }).filter((file) => file.endsWith('.json'))
    it.each(examples)('initializes the HomeKit nodes in %s', async (file) => {
        const flow: (TestFlowNode & {
            pinCode?: string
            payloadType?: string
            payload?: string
        })[] = JSON.parse(readFileSync(join('examples', file), 'utf8'))
        // The editor validates this field even when props omits msg.payload.
        for (const node of flow) {
            if (node.type === 'inject' && node.payloadType === 'json') {
                expect(
                    () => JSON.parse(node.payload ?? ''),
                    node.id
                ).not.toThrow()
            }
        }
        const nodes = flow.filter((n) => n.type.startsWith('homekit-'))
        const services = nodes.filter((n) => n.type === 'homekit-service2')
        expect(services.length).toBeGreaterThan(0)
        expect(nodes).toHaveLength(services.length + 1)
        const bridge = nodes.find((n) => n.type === 'homekit-bridge')
        expect(bridge?.pinCode).toMatch(/^\d{4}-\d{4}$/)
        for (const service of services) {
            expect(service.outputMode).toBe('events')
            const hasPlugins =
                Array.isArray(service.plugins) && service.plugins.length > 0
            expect(hasPlugins ? [1, 2] : [1]).toContain(service.wires?.length)
            expect(service.outputs).toBe(service.wires?.length)
            for (const target of service.wires?.flat() ?? []) {
                expect(flow.some((n) => n.id === target)).toBe(true)
            }
        }
        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            nodes
        )
        for (const service of services) {
            await waitForService(getServiceNode(service.id))
        }
    })
})
