import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

const html = readFileSync('build/nodes/nrchkb.html', 'utf8')
const forbiddenCodes = html.match(/const forbiddenPinCodes = \[[\s\S]*?]/)?.[0]
const validator = html.match(
    /const validatePinCode = function \(value\) [{][\s\S]*?\n {4}[}]/
)?.[0]
if (!forbiddenCodes || !validator) {
    throw new Error('HomeKit editor PIN validator not found')
}
const validate = vm.runInNewContext(
    `${forbiddenCodes}\n${validator}\nvalidatePinCode`,
    {
        RED: {
            validators: {
                regex: (pattern: RegExp) => (value: string) =>
                    pattern.test(value),
            },
        },
    }
) as (value: string) => boolean

describe('HomeKit editor PIN validation', () => {
    it.each(['03145154', '0314-5154', '031-45-154'])('accepts %s', (value) =>
        expect(validate(value)).toBe(true)
    )

    it.each([
        '',
        '0314515',
        '031451544',
        'x0314-5154x',
        '0314-5154\n',
        '031 45 154',
        '11111111',
        '1111-1111',
        '111-11-111',
        '12345678',
    ])('rejects malformed or forbidden PIN %s', (value) =>
        expect(validate(value)).toBe(false)
    )
})

describe('HomeKit editor PIN compatibility', () => {
    it.each([
        ['build/nodes/bridge.html', 'homekit-bridge'],
        ['build/nodes/standalone.html', 'homekit-standalone'],
    ])(
        'preserves imported PINs and generates missing ones in %s',
        (filename, nodeType) => {
            const nodeHtml = readFileSync(filename, 'utf8')
            const scripts = [
                ...nodeHtml.matchAll(
                    /<script type="text\/javascript">([\s\S]*?)<\/script>/g
                ),
            ]
                .map((match) => match[1])
                .join('\n')
            const definitions: Record<
                string,
                {
                    defaults: { pinCode: { validate: typeof validate } }
                    oneditprepare: (this: Record<string, unknown>) => void
                }
            > = {}
            const values: Record<string, unknown> = {}
            const stub = (selector: string): Record<string, unknown> => ({
                append: () => stub(selector),
                attr: () => stub(selector),
                change: () => stub(selector),
                closest: () => stub(selector),
                fadeIn: () => stub(selector),
                fadeOut: () => stub(selector),
                filter: () => stub(selector),
                find: () => stub(selector),
                hide: () => stub(selector),
                prop: () => stub(selector),
                show: () => stub(selector),
                stop: () => stub(selector),
                text: () => stub(selector),
                typedInput: () => stub(selector),
                val: (value?: unknown) => {
                    if (value !== undefined) {
                        values[selector] = value
                        return stub(selector)
                    }
                    return values[selector]
                },
            })

            vm.runInNewContext(scripts, {
                $: stub,
                RED: {
                    nodes: {
                        registerType: (
                            type: string,
                            def: (typeof definitions)[string]
                        ) => {
                            definitions[type] = def
                        },
                    },
                },
                accessoryCategories: {},
                appendNRCHKBLogLevelRow: () => undefined,
                applyAdvertiserRecommendation: () => undefined,
                generatePinCode: () => '6861-0644',
                hostNameValidator: () => true,
                nrchkbVersion: 'test',
                validatePinCode: validate,
                versionValidator: () => true,
                window: { matchMedia: () => ({ matches: true }) },
            })

            const node: Record<string, unknown> = {
                id: 'host-1',
                pinCode: '',
                allowMessagePassthrough: true,
            }
            definitions[nodeType].oneditprepare.call(node)

            expect(values['#node-config-input-pinCode']).toBe('6861-0644')
            expect(node.pinCode).toBe('')

            const check = definitions[nodeType].defaults.pinCode.validate
            const selector = '#node-config-input-pinCode'
            for (const pinCode of ['111-11-111', '1111-1111', '12345678']) {
                // Node-RED serializes each original property in _config on import.
                const imported = {
                    ...node,
                    pinCode,
                    _config: { pinCode: JSON.stringify(pinCode) },
                }
                values[selector] = pinCode
                expect(check.call(imported, pinCode)).toBe(true)
                definitions[nodeType].oneditprepare.call(imported)
                expect(values[selector]).toBe(pinCode)
                expect(imported.pinCode).toBe(pinCode)
                expect(check.call(imported, '222-22-222')).toBe(false)
                expect(check.call(imported, '031-45-154')).toBe(true)
                expect(check.call({ ...node, pinCode }, pinCode)).toBe(false)
            }
            for (const pinCode of ['', '111-111-11', 'bad']) {
                const imported = {
                    ...node,
                    pinCode,
                    _config: { pinCode: JSON.stringify(pinCode) },
                }
                expect(check.call(imported, pinCode)).toBe(false)
            }
        }
    )
})
