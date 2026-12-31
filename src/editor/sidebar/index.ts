import { createPairing } from './pairing'
import { createTelemetry } from './telemetry'
export function initialize(getCategories: () => Record<string, string>) {
    RED.NRCHKBTelemetry = window.NRCHKBTelemetry = createTelemetry()
    RED.NRCHKBPairingQR = window.NRCHKBPairingQR = createPairing(getCategories)
    setTimeout(() => RED.NRCHKBPairingQR?.init(), 1000)
}
