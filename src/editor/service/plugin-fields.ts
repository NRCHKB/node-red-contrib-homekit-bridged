import { type Config, type Field, isConfig, pluginData } from './types'

const getPathParts = function (path: string) {
    return typeof path === 'string' && path.length
        ? path.split('.').filter(function (part) {
              return part.length > 0
          })
        : []
}

const getConfigValue = function (
    config: unknown,
    path: string,
    defaultValue: unknown
) {
    const parts = getPathParts(path)
    let current: unknown = config

    for (let index = 0; index < parts.length; index += 1) {
        if (
            !isConfig(current) ||
            !Object.prototype.hasOwnProperty.call(current, parts[index])
        ) {
            return defaultValue
        }

        current = current[parts[index]]
    }

    return current === undefined ? defaultValue : current
}

const createPluginFieldId = function (sectionId: string, field: Field) {
    return (
        sectionId +
        '-' +
        (field.path || 'field').replace(/[^a-zA-Z0-9_-]/g, '-')
    )
}

const appendPluginFieldHelp = function (
    row: JQuery,
    input: JQuery,
    fieldId: string,
    field: Field
) {
    const helpText = field.description || field.placeholder || ''

    if (!helpText) {
        return
    }

    const helpId = fieldId + '-help'
    input.attr('aria-describedby', helpId)
    $('<div/>', {
        id: helpId,
        class: 'nrchkb-plugin-instance-help',
    })
        .text(helpText)
        .appendTo(row)
}

export const renderPluginField = function (
    body: JQuery,
    section: JQuery,
    field: Field,
    config: Config
) {
    const sectionId = section.attr('id') ?? ''
    const fieldId = createPluginFieldId(sectionId, field)
    let value = getConfigValue(config, field.path, field.default)
    if (
        (value === '' || value === undefined) &&
        field.type === 'dynamic-select'
    ) {
        const initialEntry = pluginData(section, 'pluginInitialEntry')
        const initialValue = getConfigValue(
            initialEntry?.config || {},
            field.path,
            undefined
        )

        if (initialValue !== '' && initialValue !== undefined) {
            value = initialValue
        }
    }
    const row = $('<div/>', {
        class:
            'form-row' +
            (field.type === 'checkbox'
                ? ' nrchkb-checkbox-row nrchkb-plugin-instance-check-row'
                : field.type === 'textarea'
                  ? ' nrchkb-plugin-instance-textarea-row'
                  : ''),
    }).appendTo(body)

    let input: JQuery

    if (field.type === 'checkbox') {
        const label = $('<label/>', {
            class: 'nrchkb-checkbox-label nrchkb-plugin-instance-check',
            for: fieldId,
        }).appendTo(row)
        input = $('<input/>', { type: 'checkbox', id: fieldId }).appendTo(label)
        $('<span/>')
            .append(field.icon ? $('<i/>', { class: 'fa ' + field.icon }) : $())
            .append(field.icon ? ' ' : '')
            .append(document.createTextNode(field.label || field.path))
            .appendTo(label)
        input.prop('checked', !!value)
    } else {
        const label = $('<label/>', { for: fieldId }).appendTo(row)

        if (field.icon) {
            $('<i/>', { class: 'fa ' + field.icon }).appendTo(label)
            label.append(' ')
        }

        label.append(document.createTextNode(field.label || field.path))
        if (field.type === 'select' || field.type === 'dynamic-select') {
            input = $('<select/>', {
                id: fieldId,
                class: 'nrchkb-plugin-instance-select',
            }).appendTo(row)
            ;(field.options || []).forEach(function (option) {
                $('<option/>')
                    .val(option.value)
                    .text(option.label)
                    .appendTo(input)
            })
            input.val(String(value ?? ''))
        } else if (field.type === 'textarea') {
            input = $('<textarea/>', {
                id: fieldId,
                class: 'nrchkb-plugin-instance-textarea',
                rows: 4,
            }).appendTo(row)
            input.val(String(value ?? ''))
        } else {
            input = $('<input/>', {
                type:
                    field.type === 'number'
                        ? 'number'
                        : field.type === 'password'
                          ? 'password'
                          : 'text',
                id: fieldId,
                placeholder: field.placeholder || '',
            }).appendTo(row)
            input.val(String(value ?? ''))
        }
    }
    input.attr('data-plugin-config-path', field.path).data('pluginField', field)

    if (
        field.type === 'config-node' &&
        field.configNodeType &&
        RED.editor &&
        RED.editor.prepareConfigNodeSelect
    ) {
        const property = fieldId.replace(/^node-input-/, '')
        const node: Config = {}
        node[property] = value === undefined ? '' : value

        RED.editor.prepareConfigNodeSelect(
            node,
            property,
            field.configNodeType,
            'node-input'
        )

        input = $('#' + fieldId)
        input
            .attr('data-plugin-config-path', field.path)
            .data('pluginField', field)
    }

    if (field.type === 'dynamic-select') {
        input.attr('data-plugin-dynamic-select', 'true')
        input.data('pluginDynamicValue', value === undefined ? '' : value)
    }

    appendPluginFieldHelp(row, input, fieldId, field)
}

export function bindPluginVisibility(section: JQuery) {
    const controls = new Map<string, JQuery>()
    section.find('[data-plugin-config-path]').each(function () {
        const input = $(this)
        const path = input.attr('data-plugin-config-path')
        if (path) controls.set(path, input)
    })
    for (const input of controls.values()) {
        const conditions = pluginData(input, 'pluginField')?.visibleWhen
        if (!conditions) continue
        const rules = Object.entries(conditions)
        const update = () => {
            const visible = rules.every(([path, values]) =>
                values.includes(String(controls.get(path)?.val()))
            )
            input.closest('.form-row').toggle(visible)
        }
        for (const [path] of rules) controls.get(path)?.on('change', update)
        update()
    }
}

export function loadDynamicPluginSelect(
    section: JQuery,
    input: JQuery,
    syncPluginsInput: () => void
) {
    const field = pluginData(input, 'pluginField')
    const selectedValue = String(
        input.val() || pluginData(input, 'pluginDynamicValue') || ''
    )

    if (!field?.optionsUrl) {
        return
    }

    let url = field.optionsUrl
    if (field.optionsDependsOn) {
        const dependsInput = section.find(
            '[data-plugin-config-path="' + field.optionsDependsOn + '"]'
        )
        const dependsValue = dependsInput.val()

        if (!dependsValue) {
            input.empty()
            $('<option/>')
                .val('')
                .text(
                    nrchkbText(
                        'plugins.chooseControllerFirst',
                        'Choose a controller first'
                    )
                )
                .appendTo(input)
            input.val('')
            syncPluginsInput()
            return
        }

        url = url.replace(
            '{' + field.optionsDependsOn + '}',
            encodeURIComponent(String(dependsValue))
        )
    }

    input.empty()
    $('<option/>')
        .val('')
        .text(nrchkbText('common.loading', 'Loading...'))
        .appendTo(input)

    $.getJSON(url, function (options: Field['options']) {
        input.empty()
        $('<option/>')
            .val('')
            .text(nrchkbText('common.choose', 'Choose...'))
            .appendTo(input)
        ;(options || []).forEach(function (option) {
            $('<option/>').val(option.value).text(option.label).appendTo(input)
        })
        if (
            selectedValue &&
            input.find('option').filter(function () {
                return $(this).val() === selectedValue
            }).length === 0
        ) {
            $('<option/>')
                .val(selectedValue)
                .text(
                    nrchkbText('plugins.savedCamera', 'Saved camera') +
                        ' (' +
                        selectedValue +
                        ')'
                )
                .appendTo(input)
        }
        input.val(selectedValue)
        input.data('pluginDynamicValue', input.val() || selectedValue)
        syncPluginsInput()
    }).fail(function () {
        input.empty()
        $('<option/>')
            .val('')
            .text(
                nrchkbText(
                    'plugins.camerasLoadFailed',
                    'Unable to load cameras'
                )
            )
            .appendTo(input)
        if (selectedValue) {
            $('<option/>')
                .val(selectedValue)
                .text(selectedValue)
                .appendTo(input)
            input.val(selectedValue)
        }
        input.data('pluginDynamicValue', input.val() || selectedValue)
        syncPluginsInput()
    })
}

export { getPathParts }
