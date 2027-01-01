import { afterEach, expect, it, vi } from 'vitest'
import { readPluginConfig } from './plugin-config'
import { renderPluginField } from './plugin-fields'

afterEach(() => vi.unstubAllGlobals())

it.each([true, false])(
    'renders one checkbox and saves a boolean when initialized to %s',
    (initial) => {
        const inputs: Control[] = []
        class Control {
            constructor(private attrs: Record<string, unknown> = {}) {}
            append() {
                return this
            }
            appendTo() {
                return this
            }
            attr(key: string, value: unknown) {
                if (value === undefined) return this.attrs[key]
                this.attrs[key] = value
                return this
            }
            prop = this.attr
            data = this.attr
            is(selector: string) {
                return selector === ':checked' && this.attrs.checked
            }
            find() {
                return {
                    each(callback: () => void) {
                        for (const input of inputs) callback.call(input)
                    },
                }
            }
        }
        const jquery = Object.assign(
            (tag: unknown, attributes: Record<string, unknown>) => {
                if (tag instanceof Control) return tag
                const element = new Control(attributes)
                if (tag === '<input/>') inputs.push(element)
                return element
            },
            {
                extend: (
                    _deep: boolean,
                    target: object,
                    ...sources: object[]
                ) => Object.assign(target, ...sources),
            }
        )
        vi.stubGlobal('$', jquery)
        vi.stubGlobal('document', { createTextNode: (text: string) => text })
        const section = new Control({ id: 'options' }) as unknown as JQuery
        renderPluginField(
            section,
            section,
            { type: 'checkbox', label: 'Enabled', path: 'enabled' },
            { enabled: initial }
        )
        expect(inputs).toHaveLength(1)
        expect(inputs[0].is(':checked')).toBe(initial)
        inputs[0].prop('checked', !initial)
        expect(readPluginConfig(section, { id: 'example' })).toEqual({
            enabled: !initial,
        })
    }
)
