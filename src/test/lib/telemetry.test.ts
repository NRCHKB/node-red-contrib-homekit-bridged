import * as fs from 'node:fs'
import * as path from 'node:path'
import { Characteristic } from '@homebridge/hap-nodejs'
import { describe, expect, it, vi } from 'vitest'
import { createMockRED, useTelemetryDirectory } from '../test-utils/telemetry'

const {
    bucketMessageCount,
    classifyCharacteristicKey,
    defaultScopes,
    TELEMETRY_CONSENT_VERSION,
    TELEMETRY_STATE_FILENAME,
    TelemetryService,
} =
    require('../../../build/lib/Telemetry') as typeof import('../../lib/Telemetry')

describe('Telemetry consent and usage', () => {
    const tempDir = useTelemetryDirectory()
    it('starts timers on consent and clears them immediately on opt-out', () => {
        vi.useFakeTimers()
        const service = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        service.startScheduler()
        expect(vi.getTimerCount()).toBe(0)
        expect(service.getStatus(true).revision).toBe(0)
        service.updateConsent({ ...defaultScopes(), nrchkb_version: true })
        expect(service.getStatus(true).revision).toBe(1)
        expect(vi.getTimerCount()).toBe(2)
        service.updateConsent(defaultScopes())
        expect(service.getStatus(true).revision).toBe(2)
        expect(vi.getTimerCount()).toBe(0)
        const reloaded = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        expect(reloaded.getStatus(true).revision).toBe(2)
    })

    it('buckets message counts using power-of-10 ranges', () => {
        expect(bucketMessageCount(-5)).toBe('0')
        expect(bucketMessageCount(0)).toBe('0')
        expect(bucketMessageCount(1)).toBe('1-100')
        expect(bucketMessageCount(100)).toBe('1-100')
        expect(bucketMessageCount(101)).toBe('101-1k')
        expect(bucketMessageCount(1000)).toBe('101-1k')
        expect(bucketMessageCount(1001)).toBe('1k-10k')
        expect(bucketMessageCount(10000)).toBe('1k-10k')
        expect(bucketMessageCount(10001)).toBe('10k-100k')
        expect(bucketMessageCount(100000)).toBe('10k-100k')
        expect(bucketMessageCount(100001)).toBe('100k+')
    })

    it('classifies standard HAP and built-in Eve characteristics while bucketing custom ones', () => {
        const customKey = 'MyPrivateFrontGateSensor'
        class CustomTestChar extends Characteristic {
            static readonly UUID = '00000001-0000-1000-8000-0026BB765291'
            constructor() {
                super(customKey, CustomTestChar.UUID, {
                    format: 'bool' as never,
                    perms: [] as never,
                })
            }
        }
        Object.defineProperty(Characteristic, customKey, {
            value: CustomTestChar,
            configurable: true,
        })
        try {
            expect(classifyCharacteristicKey('On')).toBe('On')
            expect(classifyCharacteristicKey('Brightness')).toBe('Brightness')
            expect(classifyCharacteristicKey('Eve-Watt')).toBe('Eve-Watt')
            expect(classifyCharacteristicKey('EveS2R1')).toBe('EveS2R1')
            expect(classifyCharacteristicKey(customKey)).toBe('Custom')
        } finally {
            delete (Characteristic as unknown as Record<string, unknown>)[
                customKey
            ]
        }
    })

    it('starts undecided with all scopes unchecked and no distinct_id', () => {
        const service = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        const status = service.getStatus(true)
        expect(status.decisionMade).toBe(false)
        expect(status.needsPrompt).toBe(true)
        expect(status.scopes).toEqual(defaultScopes())
        expect(service.preview(defaultScopes())).toBeNull()
        expect(service.getState().distinct_id).toBeUndefined()
    })

    it('lazy-creates distinct_id on opt-in and deletes it on opt-out', () => {
        const service = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })

        // Clicking Approve & Save with nothing checked is treated as opt-out
        const optedOut = service.updateConsent(defaultScopes())
        expect(optedOut.decisionMade).toBe(true)
        expect(optedOut.distinct_id).toBeUndefined()
        expect(service.needsPrompt()).toBe(false)

        // Opt in to one scope -> generates distinct_id
        const optedIn = service.updateConsent({
            ...defaultScopes(),
            nrchkb_version: true,
        })
        expect(optedIn.decisionMade).toBe(true)
        expect(optedIn.distinct_id).toBeTruthy()
        const firstId = optedIn.distinct_id

        // Opt out again -> deletes distinct_id from memory and disk
        const optedOutAgain = service.updateConsent(defaultScopes())
        expect(optedOutAgain.distinct_id).toBeUndefined()

        const saved = JSON.parse(
            fs.readFileSync(
                path.join(tempDir(), TELEMETRY_STATE_FILENAME),
                'utf8'
            )
        )
        expect(saved.decisionMade).toBe(true)
        expect(saved.distinct_id).toBeUndefined()

        // Re-opting in generates a fresh UUID
        const reOptedIn = service.updateConsent({
            ...defaultScopes(),
            runtime_env: true,
        })
        expect(reOptedIn.distinct_id).toBeTruthy()
        expect(reOptedIn.distinct_id).not.toBe(firstId)
    })

    it('re-prompts when consent version is older than current while preserving existing scopes', () => {
        fs.writeFileSync(
            path.join(tempDir(), TELEMETRY_STATE_FILENAME),
            JSON.stringify({
                decisionMade: true,
                version: TELEMETRY_CONSENT_VERSION - 1,
                distinct_id: 'existing-id',
                scopes: {
                    nrchkb_version: true,
                    runtime_env: false,
                    usage_counts: true,
                },
            })
        )

        const service = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        expect(service.needsPrompt()).toBe(true)
        expect(service.getState().scopes.nrchkb_version).toBe(true)
        expect(service.getState().scopes.usage_counts).toBe(true)
        // New/unspecified scopes default to false
        expect(service.getState().scopes.used_plugins).toBe(false)
        expect(service.getState().scopes.daily_message_rate).toBe(false)
        const approved = service.getState().scopes
        service.updateConsent(approved)
        service.stopScheduler()
        const reloaded = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        expect(reloaded.needsPrompt()).toBe(false)
        expect(reloaded.getState().scopes).toEqual(approved)
    })

    it('recovers gracefully from corrupt state files', () => {
        fs.writeFileSync(
            path.join(tempDir(), TELEMETRY_STATE_FILENAME),
            '{not valid json'
        )
        const service = new TelemetryService({
            RED: createMockRED(),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        expect(service.getState().decisionMade).toBe(false)
        expect(service.getState().scopes).toEqual(defaultScopes())
    })

    it('collects node, service, characteristic, and plugin counts cleanly', () => {
        const nodes = [
            { id: 'b1', type: 'homekit-bridge' },
            {
                id: 's1',
                type: 'homekit-service2',
                serviceName: 'Lightbulb',
                characteristicProperties: JSON.stringify({
                    On: {},
                    Brightness: {},
                    SecretCustomThing: {},
                }),
                plugins: JSON.stringify([{ id: 'nrchkb-plugin-inline:foo' }]),
            },
            {
                id: 'p1',
                type: 'homekit-plugin-instance',
                pluginId: 'nrchkb-plugin-example:bar',
            },
            { id: 'other', type: 'inject' },
        ]
        const service = new TelemetryService({
            RED: createMockRED(nodes),
            userDir: tempDir(),
            nrchkbVersion: '2.2.0',
        })
        service.updateConsent({ daily_message_rate: true })
        service.stopScheduler()
        service.recordHapEvents(250)
        service.recordFlowMessage(12)

        const candidate = service.preview({
            ...defaultScopes(),
            usage_counts: true,
            used_plugins: true,
        })!.properties
        expect(candidate.nodes).toEqual({
            'homekit-bridge': 1,
            'homekit-service2': 1,
            'homekit-plugin-instance': 1,
        })
        expect(candidate.services).toEqual({ Lightbulb: 1 })
        expect(candidate.characteristics).toEqual({
            On: 1,
            Brightness: 1,
            Custom: 1,
        })
        expect(candidate.used_plugins).toEqual({
            'nrchkb-plugin-inline:foo@unknown': 1,
            'nrchkb-plugin-example:bar@unknown': 1,
        })
        expect(candidate.daily_hap_events_bucket).toBeUndefined()
    })
})
