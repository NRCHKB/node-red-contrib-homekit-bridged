import { Characteristic, Formats, Perms, Service } from '@homebridge/hap-nodejs'

function historyCharacteristic(
    code: string,
    name: string,
    write = false
): { new (): Characteristic; readonly UUID: string } {
    const id = 'E863F' + code + '-079E-48FF-8F27-9C2605A29F52'
    return class extends Characteristic {
        static readonly UUID = id
        constructor() {
            super(name, id, {
                format: Formats.DATA,
                perms: write
                    ? [Perms.PAIRED_WRITE, Perms.HIDDEN]
                    : [Perms.PAIRED_READ, Perms.NOTIFY, Perms.HIDDEN],
            })
        }
    }
}
export const EveS2R1 = historyCharacteristic('116', 'Eve-S2R1')
export const EveS2R2 = historyCharacteristic('117', 'Eve-S2R2')
export const EveS2W1 = historyCharacteristic('11C', 'Eve-S2W1', true)
export const EveS2W2 = historyCharacteristic('121', 'Eve-S2W2', true)

export class EveHistoryData extends Service {
    static readonly UUID = 'E863F007-079E-48FF-8F27-9C2605A29F52'
    constructor() {
        super('EveHistoryData', EveHistoryData.UUID)
        for (const c of [EveS2R1, EveS2R2, EveS2W1, EveS2W2])
            this.addCharacteristic(c)
    }
}
