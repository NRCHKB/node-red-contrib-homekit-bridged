import {
    Access,
    Characteristic,
    Formats,
    Perms,
    Service,
    Units,
} from '@homebridge/hap-nodejs'
import { eventOnly } from './runtime/CharacteristicState'

export function catalogue(serviceName: string) {
    const type =
        serviceName === 'Camera' ? 'CameraRTPStreamManagement' : serviceName
    const ctor = Object.getOwnPropertyDescriptor(Service, type)?.value
    const service: Service | undefined =
        ctor?.prototype instanceof Service ? new ctor() : undefined
    const required = new Set(service?.characteristics.map((c) => c.UUID))
    const optional = new Set(
        service?.optionalCharacteristics.map((c) => c.UUID)
    )
    const entries = Object.getOwnPropertyNames(Characteristic).flatMap(
        (key) => {
            const descriptor = Object.getOwnPropertyDescriptor(
                Characteristic,
                key
            )
            const Type = descriptor?.value
            if (!Type?.UUID || !(Type.prototype instanceof Characteristic))
                return []
            try {
                const c: Characteristic = new Type()
                const group = !descriptor?.enumerable
                    ? 'Custom'
                    : required.has(c.UUID)
                      ? 'Required'
                      : optional.has(c.UUID)
                        ? 'Optional'
                        : 'Other'
                const labels = Object.entries(Type)
                    .filter(([, v]) => typeof v === 'number')
                    .map(([label, v]) => ({ label, value: String(v) }))
                return [
                    {
                        key,
                        uuid: c.UUID,
                        group,
                        props:
                            c.UUID === Characteristic.CurrentTemperature.UUID
                                ? { ...c.props, minValue: -100 }
                                : c.props,
                        labels,
                        event: eventOnly(c.UUID),
                    },
                ]
            } catch {
                return []
            }
        }
    )
    return {
        entries,
        formats: Object.values(Formats),
        units: Object.values(Units),
        permissions: [...new Set(Object.values(Perms))],
        access: Object.keys(Access)
            .filter((k) => Number.isNaN(Number(k)))
            .map((label) => ({
                label,
                value: String(Access[label as keyof typeof Access]),
            })),
    }
}
