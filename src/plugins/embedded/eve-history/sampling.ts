import {
    type Accessory,
    Characteristic,
    type Service,
    type ServiceCharacteristicChange,
} from '@homebridge/hap-nodejs'
import { profiles, type Reading } from './protocol'
import { type History, now } from './store'

const defaults: Record<string, string> = {
    temp: Characteristic.CurrentTemperature.UUID,
    currentTemp: Characteristic.CurrentTemperature.UUID,
    setTemp: Characteristic.TargetTemperature.UUID,
    humidity: Characteristic.CurrentRelativeHumidity.UUID,
    ppm: Characteristic.CarbonDioxideLevel.UUID,
    voc: Characteristic.VOCDensity.UUID,
    pressure: 'E863F10F-079E-48FF-8F27-9C2605A29F52',
    power: 'E863F10D-079E-48FF-8F27-9C2605A29F52',
}
const states: Record<string, string> = {
    door: Characteristic.ContactSensorState.UUID,
    motion: Characteristic.MotionDetected.UUID,
    switch: Characteristic.On.UUID,
    aqua: Characteristic.Active.UUID,
}
export type Mapping = Record<
    string,
    { service?: string; characteristic?: string }
>

export class Sampler {
    private sources = new Map<Characteristic, string>()
    private services = new Set<Service>()
    private latest = new Map<string, { time: number; value: number }>()
    private start = now()
    private integrated = this.start
    private sum = 0
    private covered = 0
    constructor(
        private store: History,
        private interval: number,
        private policy: string,
        private timeout: number,
        private warn: (message: string) => void
    ) {}
    bind(accessory: Accessory, mapping: Mapping) {
        const next = new Map<Characteristic, string>()
        const profile = this.store.profile
        for (const key of profiles[profile].slice(1)) {
            const rule = mapping[key]
            const id =
                rule?.characteristic ??
                (key === 'status' ? states[profile] : defaults[key])
            if (!id) continue
            const matches = accessory.services
                .filter(
                    (s) =>
                        !rule?.service ||
                        [s.subtype, s.displayName].includes(rule.service)
                )
                .flatMap((s) => s.characteristics)
                .filter((c) => c.UUID === id || c.displayName === id)
            if (matches.length > 1)
                this.warn('Ambiguous Eve History source: ' + key)
            if (matches.length === 1) next.set(matches[0], key)
        }
        for (const [c, k] of this.sources)
            if (next.get(c) !== k) {
                this.latest.delete(k)
                if (k === 'power') this.resetWindow(now())
            }
        this.sources = next
        for (const service of this.services)
            if (!accessory.services.includes(service)) {
                service.removeListener('characteristic-change', this.observe)
                this.services.delete(service)
            }
        for (const service of accessory.services)
            if (!this.services.has(service)) {
                service.on('characteristic-change', this.observe)
                this.services.add(service)
            }
    }
    unavailable(characteristic: Characteristic) {
        const key = this.sources.get(characteristic)
        if (!key || key === 'status' || this.policy === 'hold') return
        if (key === 'power') this.integrate(now())
        this.latest.delete(key)
    }
    close() {
        for (const service of this.services)
            service.removeListener('characteristic-change', this.observe)
        this.services.clear()
    }
    private observe = (change: ServiceCharacteristicChange) => {
        const key = this.sources.get(change.characteristic)
        if (!key || change.reason === 'read' || change.newValue === null) return
        this.update(key, Number(change.newValue), now())
    }
    private integrate(time: number) {
        const last = this.latest.get('power')
        if (last) {
            const end =
                this.policy === 'hold'
                    ? time
                    : Math.min(time, last.time + this.timeout)
            const elapsed = Math.max(0, end - this.integrated)
            this.sum += elapsed * last.value
            this.covered += elapsed
        }
        this.integrated = time
    }
    private resetWindow(time: number) {
        this.sum = this.covered = 0
        this.integrated = this.start = time
    }
    update(key: string, value: number, time: number) {
        if (!Number.isFinite(value)) return
        this.tick(time)
        if (key === 'power') this.integrate(time)
        const previous = this.latest.get(key)?.value
        this.latest.set(key, { time, value })
        if (
            previous !== value &&
            (key === 'status' || this.store.profile === 'thermo')
        )
            this.sample(time, true)
    }
    tick(time: number) {
        if (states[this.store.profile] || time < this.start + this.interval)
            return
        if (time < this.start + 2 * this.interval)
            this.sample(this.start + this.interval, false)
        this.resetWindow(time)
    }
    private sample(time: number, event: boolean) {
        const row: Reading = { time }
        for (const key of profiles[this.store.profile].slice(1)) {
            if (key === 'waterAmount' && row.status === 1) continue
            const last = this.latest.get(key)
            if (
                !last ||
                (!event && this.policy === 'fresh' && last.time < this.start) ||
                (key !== 'power' &&
                    key !== 'status' &&
                    this.policy !== 'hold' &&
                    time - last.time > this.timeout)
            ) {
                if (this.store.profile === 'weather') continue
                return
            }
            if (key === 'power') {
                this.integrate(time)
                // Eve assumes a full ten minutes. Do not extrapolate partial coverage.
                if (this.covered !== this.interval) return
                row.power = this.sum / this.covered
            } else {
                row[key] = last.value
            }
        }
        if (Object.keys(row).length === 1) return
        try {
            this.store.add([row])
        } catch (e) {
            this.warn(String(e))
        }
    }
}
