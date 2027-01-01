/// <reference path="../../editor/characteristics/globals.d.ts" />

import { Characteristic } from '@homebridge/hap-nodejs'
import { describe, expect, it } from 'vitest'
import type {
    CatalogueEntry,
    CharacteristicDocument,
} from '../../editor/characteristics/types'

const { validValue } = require('../../../build/lib/runtime/CharacteristicState')

import * as model from '../../editor/characteristics/model'
import * as template from '../../editor/characteristics/template-json'

const editor = { ...model, ...template }
const { catalogue } = require('../../../build/lib/CharacteristicCatalogue')
it.each([
    ['data', 'AA==', true],
    ['data', 'AB==', false],
    ['tlv8', '%%%=', false],
    ['uint8', 256, false],
    ['int', -1, true],
    ['bool', 1, false],
    ['string', '', true],
] as const)(
    'uses the same constraints for %s defaults and restored %s',
    (format, value, valid) => {
        const props = { format }
        expect(validValue({ props }, value)).toBe(valid)
        expect(
            editor.problem(props, {
                startup: 'default',
                defaultValue: value,
            }) === ''
        ).toBe(valid)
    }
)

it('derives service relationships from HAP and checks effective limits', () => {
    const { entries } = catalogue('Lightbulb')
    expect(entries.find((e: any) => e.key === 'On').group).toBe('Required')
    expect(entries.find((e: any) => e.key === 'Brightness').group).toBe(
        'Optional'
    )
    expect(entries.find((e: any) => e.key === 'ButtonEvent').event).toBe(true)
    const c = new Characteristic.Brightness().setProps({
        maxValue: 80,
        minStep: 5,
    })
    for (const v of [-1, 1, 81, Infinity, NaN, '5'])
        expect(validValue(c, v)).toBe(false)
    expect(validValue(c, 0)).toBe(true)
    expect(validValue(new Characteristic.Name(), '')).toBe(true)
})

describe('Characteristic Properties views', () => {
    const entries = new Map<string, CatalogueEntry>(
        catalogue('Lightbulb').entries.map((e: CatalogueEntry) => [e.key, e])
    )
    it('shows required rows once in Advanced without storing inherited values', () => {
        const doc = { Brightness: { minValue: 3 } }
        const rows = () => editor.advancedRows(doc, entries.values())
        expect([...rows().keys()]).toEqual(['On', 'Brightness'])
        const on = rows().get('On')!
        expect(on).toEqual({})
        expect(doc).not.toHaveProperty('On')
        on._nrchkb = { startup: 'wait' }
        editor.storeRow(doc, 'On', on, true)
        expect(rows().get('On')).toEqual({ _nrchkb: { startup: 'wait' } })
        expect([...rows().keys()]).toEqual(['On', 'Brightness'])
        editor.storeRow(doc, 'On', {}, true)
        expect(doc).toEqual({ Brightness: { minValue: 3 } })
        expect(rows().has('On')).toBe(true)
        editor.storeRow(doc, 'Brightness', {}, false)
        expect(doc).toEqual({ Brightness: {} })
    })
    it('infers the view from saved capabilities without adding required rows', () => {
        const doc = editor.parse('{}')
        expect(editor.openingMode(doc, entries)).toBe('basic')
        expect(doc).toEqual({})
        for (const startup of ['normal', 'wait', 'restore', 'default']) {
            const state =
                startup === 'default'
                    ? { startup, defaultValue: false }
                    : { startup }
            expect(
                editor.openingMode(
                    { On: { _nrchkb: state }, Brightness: {} },
                    entries
                )
            ).toBe('basic')
        }
        const examples: CharacteristicDocument[] = [
            { On: { _nrchkb: { startup: 'restore', defaultValue: false } } },
            { On: { _nrchkb: { startup: '${MODE}' } } },
            { Brightness: { minValue: 0 } },
            { CurrentTemperature: {} },
            { MyCustomValue: {} },
            { On: { _nrchkb: { future: true } } },
        ]
        for (const advanced of examples)
            expect(editor.openingMode(advanced, entries)).toBe('advanced')
        expect(editor.friendly('TargetHeatingCoolingState')).toBe(
            'Target Heating/Cooling State'
        )
    })
    it('points to every incompatible value while keeping valid JSON saveable', () => {
        const raw =
            '{"On":{"description":"Room ${NAME}"},"Brightness":{"minValue":18446744073709551615},"Hue":null}'
        const { issues, invalid } = editor.inspect(raw)
        expect(invalid).toBe(false)
        expect(editor.validJSON(raw)).toBe(true)
        expect(issues).toMatchObject([
            { path: 'On.description', offset: raw.indexOf('"Room') },
            { path: 'Brightness.minValue', offset: raw.indexOf('1844') },
            { path: 'Hue', offset: raw.indexOf('null') },
        ])
        expect(editor.inspect('{"On":{},"On":{}}').issues[0].path).toBe('On')
        expect(editor.inspect('{"On":{"_nrchkb":false}}').issues[0].path).toBe(
            'On._nrchkb'
        )
    })
    it('keeps syntax positions aligned after a bare environment reference', () => {
        const raw = '{"Brightness":{"minValue":${MINIMUM},\n}}'
        expect(editor.inspect(raw)).toMatchObject({
            invalid: true,
            issues: [{ offset: raw.indexOf('}}') }],
        })
        const fixed = raw.replace(',\n', '')
        expect(editor.inspect(fixed).issues).toEqual([])
        expect(editor.serialize(editor.parse(fixed))).toContain('${MINIMUM}')
    })
})

it('keeps unknown fields and quoted and unquoted environment syntax during edits', () => {
    const raw =
        '{"On":{"future":{"x":"Room ${NAME}"},"_nrchkb":{"startup":"restore","defaultValue":${SWITCH}}}}'
    const doc = editor.parse(raw)
    doc.On.description = 'new'
    const updated = editor.serialize(doc)
    expect(updated).toContain('"Room ${NAME}"')
    expect(updated).toContain('"defaultValue": ${SWITCH}')
    expect(editor.validJSON(updated)).toBe(true)
    expect(editor.parse(updated)).toEqual(doc)
    for (const bad of [
        '{',
        '{"On":{},"On":{}}',
        '{"On":{"minValue":18446744073709551615}}',
        '{"On":${OBJECT}}',
    ])
        expect(() => editor.parse(bad)).toThrow()
    expect(
        editor.problem(
            { format: 'bool' },
            { startup: 'default', defaultValue: false }
        )
    ).toBe('')
    expect(
        editor.problem({ format: 'int', maxValue: 3 }, { defaultValue: 4 })
    ).toBeTruthy()
})

it('expands only configured overrides and non-default startup rows', () => {
    for (const row of [{}, { _nrchkb: { startup: 'normal' } }])
        expect(editor.nonDefault(row)).toBe(false)
    for (const row of [
        { minValue: 0 },
        { sensitive: false },
        { _nrchkb: { startup: 'wait' } },
        { _nrchkb: { defaultValue: false } },
        { _nrchkb: { startup: 'restore' } },
    ])
        expect(editor.nonDefault(row)).toBe(true)
})
it('limits numeric range and unit hints to numeric HAP formats', () => {
    for (const format of ['bool', 'data', 'tlv8', 'string', undefined])
        expect(editor.numericFormat(format)).toBe(false)
    for (const format of [
        'uint8',
        'uint16',
        'uint32',
        'uint64',
        'int',
        'float',
    ])
        expect(editor.numericFormat(format)).toBe(true)
})
