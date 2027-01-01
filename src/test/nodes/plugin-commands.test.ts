import helper from 'node-red-node-test-helper'
import { describe, expect, it } from 'vitest'
import { setupServiceSuite, waitForService } from '../test-utils/service-suite'
import { getServiceNode, withTestStorage } from '../test-utils/vitest-helper'

const homekitBridgeNode = require('../../../build/nodes/bridge')
const nrchkb = withTestStorage(require('../../../build/nodes/nrchkb'))
const homekitService2Node = require('../../../build/nodes/service2')

import { Characteristic, Service } from '@homebridge/hap-nodejs'
import { vi } from 'vitest'
import type { NRCHKBPluginAttachContext } from '../../plugins/registry'
import { switchService2BridgeFlow } from '../test-utils/data'
import { pluginScenarios } from '../test-utils/plugin-scenarios'
import { waitForInput } from '../test-utils/vitest-helper'

const { registerPlugin } = require('../../../build/plugins/registry')
describe('Service 2 plugin commands', () => {
    setupServiceSuite()
    it('runs a filtered batch around a real HAP update and reports one aggregate reply', async () => {
        const { serviceId, flow } = switchService2BridgeFlow()
        const calls: string[] = []
        const plugins = ['before', 'after'].map((pluginName) => {
            const id = 'test-package:' + pluginName
            registerPlugin(
                {
                    id,
                    pluginName,
                    packageName: 'test-package',
                    displayName: pluginName,
                    version: '1.0.0',
                    author: 'NRCHKB',
                    description: 'Command test',
                    capabilities: { commands: true },
                },
                {
                    attach({ runtime, accessory }: NRCHKBPluginAttachContext) {
                        runtime!.register({
                            input(command) {
                                calls.push(pluginName)
                                if (command === 'fail')
                                    throw Error('command failed')
                                return accessory
                                    .getService(Service.Switch)!
                                    .getCharacteristic(Characteristic.On).value
                            },
                        })
                        return accessory.getService(
                            Service.AccessoryInformation
                        )!
                    },
                }
            )
            return { id }
        })
        Object.assign(flow[0], {
            plugins,
            outputs: 2,
            filter: true,
            topic: 'accepted',
        })
        await helper.load(
            [nrchkb, homekitBridgeNode, homekitService2Node],
            flow
        )
        const node = getServiceNode(serviceId)
        await waitForService(node)
        const error = vi.fn()
        node.error = error
        const output = helper.getNode('h2')
        const replies = vi.fn()
        output.on('input', replies)
        const [before, after] = plugins.map((p) => p.id)
        const batch = {
            [after]: { command: 'read' },
            [before]: { command: 'read', order: -1 },
        }
        const send = (entries: object, topic = 'accepted') =>
            node.receive({
                topic,
                payload: { On: true },
                nrchkb: { plugins: entries },
            })
        send(batch, 'other')
        send({ ...batch, 'test-package:unknown': { command: 'fail' } })
        await vi.waitFor(() => expect(error).toHaveBeenCalledOnce())
        expect(calls).toEqual([])
        expect(replies).not.toHaveBeenCalled()
        const failure = waitForInput<any>(output)
        send({ ...batch, [before]: { command: 'fail', order: -1 } })
        expect((await failure).nrchkb.results).toMatchObject({
            [before]: { success: false, error: 'command failed' },
            [after]: { success: false, skipped: true },
        })
        expect(error).toHaveBeenCalledTimes(2)
        const success = waitForInput<any>(output)
        send(batch)
        expect((await success).nrchkb.results).toEqual({
            [before]: { success: true, data: false },
            [after]: { success: true, data: true },
        })
        expect(calls).toEqual(['before', 'before', 'after'])
        expect(replies).toHaveBeenCalledTimes(2)
        const invalid = waitForInput<any>(output)
        node.receive({
            topic: 'accepted',
            payload: { Onn: true },
            nrchkb: { plugins: { [after]: { command: 'read' } } },
        })
        expect((await invalid).nrchkb.results[after]).toMatchObject({
            success: false,
            skipped: true,
        })
        expect(calls).toEqual(['before', 'before', 'after'])
    })

    for (const scenario of pluginScenarios)
        it(
            scenario.plugin.id +
                ' round-trips messages, persists on close and disables cleanly',
            async () => {
                const { serviceId, flow } = switchService2BridgeFlow()
                const deploy = async (enabled: boolean) => {
                    Object.assign(flow[0], {
                        plugins: enabled ? [scenario.plugin] : [],
                        outputs: enabled ? 2 : 1,
                    })
                    await helper.load(
                        [nrchkb, homekitBridgeNode, homekitService2Node],
                        structuredClone(flow)
                    )
                    const node = getServiceNode(serviceId)
                    await waitForService(node)
                    return node
                }
                const id = scenario.plugin.id
                const command = async (value: unknown, payload?: object) => {
                    const msg = waitForInput<Record<string, any>>(
                        helper.getNode('h2')
                    )
                    helper.getNode(serviceId).receive({
                        ...(payload && { payload }),
                        history: 'unrelated',
                        topic: 'request',
                        nrchkb: {
                            extra: 42,
                            plugins: { [id]: { command: value } },
                        },
                    })
                    const reply = await msg
                    expect(reply.payload).toEqual(payload)
                    expect(reply).toMatchObject({
                        history: 'unrelated',
                        topic: 'request',
                        nrchkb: { extra: 42 },
                    })
                    expect(reply.nrchkb.plugins).toBeUndefined()
                    expect(reply.nrchkb.results[id].success).toBe(true)
                    return reply.nrchkb.results[id].data
                }
                await deploy(true)
                const events: any[] = []
                helper.getNode('h1').on('input', (msg) => events.push(msg))
                await command(scenario.clearInput)
                const payload = {
                    ...scenario.payload,
                    Context: { source: 'test' },
                }
                expect(
                    await command(scenario.readInput, payload)
                ).toMatchObject(scenario.expected)
                expect(
                    events.some((msg) => msg.hap?.event?.name === 'change')
                ).toBe(true)
                expect(events.every((msg) => !msg.nrchkb)).toBe(true)
                const ordinary = waitForInput<Record<string, any>>(
                    helper.getNode('h1')
                )
                helper
                    .getNode(serviceId)
                    .receive({ history: 'unrelated', payload: { On: false } })
                expect((await ordinary).payload).toMatchObject({ On: false })
                await command(scenario.clearInput)
                expect(await command(scenario.writeInput)).toMatchObject(
                    scenario.writeResult
                )
                await helper.unload()
                await deploy(true)
                expect(await command(scenario.readInput)).toMatchObject(
                    scenario.expected
                )
                await helper.unload()
                const disabled = await deploy(false)
                expect(
                    disabled.accessory.services.some((s: Service) =>
                        s.UUID.startsWith(scenario.service)
                    )
                ).toBe(false)
            }
        )
})
