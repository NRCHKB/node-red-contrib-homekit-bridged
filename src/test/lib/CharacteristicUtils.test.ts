import { EventEmitter } from 'node:events'
import {
    Accessory,
    CameraController,
    Characteristic,
    decode,
    encode,
    H264Level,
    H264Profile,
    type HAPConnection,
    Service,
    SRTPCryptoSuites,
    uuid,
    writeUInt16,
} from '@homebridge/hap-nodejs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const buildLegacy = require('../../../build/lib/utils/CharacteristicUtils')
const buildEvent = require('../../../build/lib/utils/CharacteristicUtils2')

describe.each([
    ['legacy', buildLegacy],
    ['event', buildEvent],
])('%s characteristic configuration', (_name, build) => {
    afterEach(() => vi.restoreAllMocks())
    const createNode = () => ({
        config: { name: 'Temperature' },
        RED: { util: { evaluateNodeProperty: vi.fn(() => '-20') } },
        error: vi.fn(),
        nodeStatusUtils: { setStatus: vi.fn() },
    })

    it('applies properties and environment substitutions to real HAP objects', () => {
        const node = createNode()
        const service = new Service.TemperatureSensor('Temperature')
        const props = build(node).load(service, {
            characteristicProperties:
                '{"CurrentTemperature":{"minValue":${MIN_TEMP},"maxValue":80}}',
        })
        expect(props.CurrentTemperature).toMatchObject({
            minValue: -20,
            maxValue: 80,
        })
        expect(
            service.getCharacteristic(Characteristic.CurrentTemperature).props
        ).toMatchObject({ minValue: -20, maxValue: 80 })
        expect(node.RED.util.evaluateNodeProperty).toHaveBeenCalledWith(
            'MIN_TEMP',
            'env',
            node,
            {}
        )
    })

    it('subscribes to required and optional characteristics and retains removable listeners', () => {
        const node = createNode() as any
        const service = new Service.TemperatureSensor('Temperature')
        const supported = build(node).subscribeAndGetSupported(service)
        expect(supported.has('CurrentTemperature')).toBe(true)
        for (const characteristic of [
            ...service.characteristics,
            ...service.optionalCharacteristics,
        ]) {
            expect(characteristic.listeners('get')).toContain(
                node.onCharacteristicGet
            )
            expect(characteristic.listeners('set')).toContain(
                node.onCharacteristicSet
            )
            expect(characteristic.listeners('change')).toContain(
                node.onCharacteristicChange
            )
        }
        expect(
            service.getCharacteristic(Characteristic.CurrentTemperature).props
                .minValue
        ).toBe(-100)
    })

    it('lets the camera controller complete its own RTP characteristic requests', async () => {
        const node = {
            ...createNode(),
            config: { name: 'Doorbell', useEventCallback: true },
            hostNode: { config: {} },
            reachable: true,
            send: vi.fn(),
        }
        const accessory = new Accessory(
            'Doorbell',
            uuid.generate('camera characteristic callbacks')
        )
        const controller = new CameraController({
            cameraStreamCount: 1,
            delegate: {
                prepareStream: (_request, callback) =>
                    callback(undefined, { video: { port: 5011, ssrc: 1 } }),
                handleSnapshotRequest: vi.fn(),
                handleStreamRequest: vi.fn(),
            },
            streamingOptions: {
                supportedCryptoSuites: [SRTPCryptoSuites.NONE],
                video: {
                    codec: {
                        profiles: [H264Profile.BASELINE],
                        levels: [H264Level.LEVEL3_1],
                    },
                    resolutions: [[320, 240, 15]],
                },
            },
        })
        accessory.configureController(controller)

        try {
            const service = accessory.getService(
                Service.CameraRTPStreamManagement
            )!
            const supported = build(node).subscribeAndGetSupported(service)
            expect(supported.has('SetupEndpoints')).toBe(true)
            const endpoints = service.getCharacteristic(
                Characteristic.SetupEndpoints
            )
            const address = encode(
                1,
                0,
                2,
                '127.0.0.1',
                3,
                writeUInt16(5001),
                4,
                writeUInt16(5002)
            )
            const srtp = encode(1, SRTPCryptoSuites.NONE)
            const request = encode(
                1,
                Buffer.alloc(16, 1),
                3,
                address,
                4,
                srtp,
                5,
                srtp
            )
            const connection = Object.assign(new EventEmitter(), {
                localAddress: '127.0.0.1',
                getLocalAddress: () => '127.0.0.1',
            }) as unknown as HAPConnection

            const completeWrite = vi.fn()
            // Use a spy in place of HAP's one-shot callback so a duplicate
            // completion fails this assertion without throwing out of the test.
            endpoints.emit(
                'set',
                request.toString('base64'),
                completeWrite,
                undefined,
                connection
            )
            const completedBeforeSetup = completeWrite.mock.calls.length
            await Promise.resolve()
            expect(completeWrite.mock.calls).toEqual([[]])
            expect(completedBeforeSetup).toBe(0)

            const completeRead = vi.fn()
            endpoints.emit('get', completeRead, undefined, connection)
            expect(completeRead).toHaveBeenCalledTimes(1)
            const response = decode(
                Buffer.from(completeRead.mock.calls[0][1], 'base64')
            )
            expect(response[2]).toEqual(Buffer.from([0])) // SUCCESS
            expect(response[3]).toBeDefined() // accessory address

            if (_name === 'event') {
                expect(node.send).toHaveBeenCalledWith(
                    expect.objectContaining({
                        hap: expect.objectContaining({
                            event: {
                                name: 'get',
                                context: { key: 'Setup Endpoints' },
                            },
                        }),
                    })
                )
            }
        } finally {
            accessory.removeController(controller)
        }
    })
})
