export {
    prepareCustomCharacteristics,
    resizeCustomCharacteristics,
    saveCustomCharacteristics,
} from './custom-form'
export { generatePinCode, validatePinCode } from './pin'
export function sortSelectOptionsByLabel(
    select: JQuery,
    options: { text: string; element: JQuery }[]
) {
    const selectElement = select
    const sortedOptions = (options || []).sort(function (left, right) {
        return left.text.localeCompare(right.text, undefined, {
            numeric: true,
            sensitivity: 'base',
        })
    })

    sortedOptions.forEach(function (option) {
        selectElement.append(option.element)
    })
}

export function appendNRCHKBLogLevelRow(
    containerSelector: string,
    inputId: string,
    value?: string
) {
    const container = $(containerSelector)
    if (!container.length || $('#' + inputId).length) {
        return
    }

    const row = $('<div/>', {
        class: 'form-row nrchkb-log-level-row',
    }).appendTo(container)
    const label = $('<label/>', { for: inputId }).appendTo(row)
    $('<i/>', { class: 'fa fa-list-alt' }).appendTo(label)
    label.append(
        document.createTextNode(
            ' ' + nrchkbText('common.logLevel', 'Log Level')
        )
    )

    const select = $('<select/>', { id: inputId }).appendTo(row)
    ;[
        ['inherit', nrchkbText('logLevel.inherit', 'Inherit')],
        ['error', nrchkbText('logLevel.error', 'Error')],
        ['debug', nrchkbText('logLevel.debug', 'Debug')],
        ['trace', nrchkbText('logLevel.trace', 'Trace')],
        ['disabled', nrchkbText('logLevel.disabled', 'Disabled')],
    ].forEach(function (option) {
        $('<option/>', {
            value: option[0],
            text: option[1],
        }).appendTo(select)
    })

    select.val(value || 'inherit')
}
