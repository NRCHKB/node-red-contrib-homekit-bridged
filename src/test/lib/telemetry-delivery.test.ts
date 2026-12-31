import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createMockRED, useTelemetryDirectory } from '../test-utils/telemetry'

const { DAY_MS, defaultScopes, TELEMETRY_STATE_FILENAME, TelemetryService } =
    require('../../../build/lib/Telemetry') as typeof import('../../lib/Telemetry')
describe('Telemetry delivery', () => {
    const tempDir = useTelemetryDirectory()
    function fixture() {
        let now = 0
        const sendEvent = vi.fn(async (_payload: unknown) => {})
        const service = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
            sendEvent,
            nowFn: () => now,
        })
        return {
            service,
            sendEvent,
            nextDay: () => {
                now += DAY_MS
            },
        }
    }

    it('starts a new window on rate consent and discards counts on revocation', async () => {
        const { service, sendEvent, nextDay } = fixture()
        service.recordFlowMessage(200)
        service.recordHapEvents(300)
        nextDay()
        service.updateConsent({ daily_message_rate: true })
        expect(service.getCounters()).toEqual({
            hapEvents: 0,
            flowMessages: 0,
            windowStartedAt: DAY_MS,
        })
        expect(await service.sendIfDue()).toBe(false)
        expect(sendEvent).not.toHaveBeenCalled()
        service.recordFlowMessage(42)
        service.updateConsent({ nrchkb_version: true })
        service.recordFlowMessage(1)
        expect(service.getCounters().flowMessages).toBe(0)
        service.stopScheduler()
    })

    it('keeps sending only previously approved fields after a version change', async () => {
        fs.writeFileSync(
            path.join(tempDir(), TELEMETRY_STATE_FILENAME),
            JSON.stringify({
                version: 0,
                decisionMade: true,
                distinct_id: 'test',
                scopes: { nrchkb_version: true },
            })
        )
        const { service, sendEvent } = fixture()
        expect(service.needsPrompt()).toBe(true)
        await service.sendIfDue()
        expect(sendEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                properties: {
                    nrchkb_version: '2.2.0',
                    $geoip_disable: true,
                    $ip: null,
                },
            })
        )
    })

    it('does not inspect flows or runtime versions on status or version-only reporting', async () => {
        const RED = createMockRED()
        const scan = vi.spyOn(RED.nodes, 'eachNode')
        const version = vi.spyOn(
            RED as unknown as { version: () => string },
            'version'
        )
        const service = new TelemetryService({
            RED,
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
            sendEvent: vi.fn(),
        })
        service.getStatus(true)
        expect(await service.sendIfDue()).toBe(false)
        service.updateConsent({ nrchkb_version: true })
        service.stopScheduler()
        expect(await service.sendIfDue()).toBe(true)
        expect(scan).not.toHaveBeenCalled()
        expect(version).not.toHaveBeenCalled()
    })

    it('fails closed on malformed consent despite saved scope flags', async () => {
        vi.useFakeTimers()
        fs.writeFileSync(
            path.join(tempDir(), TELEMETRY_STATE_FILENAME),
            JSON.stringify({
                decisionMade: 'false',
                distinct_id: 'test',
                scopes: { daily_message_rate: true },
            })
        )
        const { service, sendEvent } = fixture()
        service.startScheduler()
        service.recordFlowMessage()
        expect(service.getCounters().flowMessages).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
        expect(await service.sendIfDue()).toBe(false)
        expect(sendEvent).not.toHaveBeenCalled()
    })

    it('coalesces overlapping schedule checks', async () => {
        const { service, sendEvent } = fixture()
        service.updateConsent({ nrchkb_version: true })
        await Promise.all([service.sendIfDue(), service.sendIfDue()])
        expect(sendEvent).toHaveBeenCalledTimes(1)
        service.stopScheduler()
    })

    it('sends the same approved fields as the preview, omitting partial windows', async () => {
        const { service, sendEvent } = fixture()
        const scopes = {
            ...defaultScopes(),
            nrchkb_version: true,
            daily_message_rate: true,
        }
        service.updateConsent(scopes)
        const preview = service.preview(scopes)
        expect(preview?.properties).toEqual({
            nrchkb_version: '2.2.0',
            $geoip_disable: true,
            $ip: null,
        })
        expect(await service.sendIfDue()).toBe(true)
        expect(sendEvent).toHaveBeenCalledWith(preview)
        expect(await service.sendIfDue()).toBe(false)
        service.stopScheduler()
    })

    it('delivers full buckets and resets after successful delivery', async () => {
        const { service, sendEvent, nextDay } = fixture()
        service.updateConsent({ daily_message_rate: true })
        service.recordHapEvents(1500)
        service.recordFlowMessage(50)
        nextDay()
        expect(await service.sendIfDue()).toBe(true)
        expect(sendEvent.mock.calls[0][0]).toMatchObject({
            properties: {
                daily_hap_events_bucket: '1k-10k',
                daily_flow_messages_bucket: '1-100',
            },
        })
        expect(service.getCounters()).toMatchObject({
            hapEvents: 0,
            flowMessages: 0,
        })
        service.stopScheduler()
    })

    it('retains the window after a transport failure', async () => {
        const { service, sendEvent, nextDay } = fixture()
        service.updateConsent({ daily_message_rate: true })
        service.recordFlowMessage()
        nextDay()
        sendEvent.mockRejectedValueOnce(Error('offline'))
        expect(await service.sendIfDue()).toBe(false)
        expect(service.getState().lastSentAt).toBeUndefined()
        expect(service.getCounters().flowMessages).toBe(1)
        service.stopScheduler()
    })
})
