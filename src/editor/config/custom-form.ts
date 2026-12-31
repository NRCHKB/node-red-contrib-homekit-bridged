import {
    type CustomCharacteristic,
    renderCharacteristic,
} from './custom-fields'

type Config = { customCharacteristics?: CustomCharacteristic[] }
export function prepareCustomCharacteristics(nrchkbConfig: Config) {
    $('#node-input-customCharacteristics-container').editableList({
        addItem: renderCharacteristic,
        removable: true,
        sortable: true,
    })

    const customCharacteristics = Array.isArray(
        nrchkbConfig.customCharacteristics
    )
        ? nrchkbConfig.customCharacteristics
        : []

    for (let i = 0; i < customCharacteristics.length; i++) {
        const customCharacteristic = customCharacteristics[i]
        $('#node-input-customCharacteristics-container').editableList(
            'addItem',
            customCharacteristic
        )
    }
}
export function resizeCustomCharacteristics(size: { height: number }) {
    const rows = $(
        '#dialog-form #node-input-logLevel-container > .form-row, #dialog-form .nrchkb-section > summary, #dialog-form .nrchkb-section-body > .form-row:not(.node-input-customCharacteristics-container-row)'
    )
    let height = size.height
    for (let i = 0; i < rows.length; i++) {
        height -= $(rows[i]).outerHeight(true) ?? 0
    }
    const editorRow = $(
        '#dialog-form .node-input-customCharacteristics-container-row'
    )
    height -=
        parseInt(editorRow.css('marginTop')) +
        parseInt(editorRow.css('marginBottom'))
    height += 16
    $('#node-input-customCharacteristics-container').editableList(
        'height',
        Math.max(150, height)
    )
}

function selectedValues(item: JQuery, selector: string) {
    const value = item.find<HTMLSelectElement>(selector).val()
    return Array.isArray(value) ? value : value ? [value] : []
}
export function saveCustomCharacteristics(nrchkbConfig: Config) {
    const customCharacteristics: CustomCharacteristic[] = []
    const items = $('#node-input-customCharacteristics-container').editableList(
        'items'
    )

    items.each(function () {
        const item = $(this)
        const name = item.find('.property-name').val()?.toString()
        const UUID = item.find('.property-uuid').val()?.toString()
        const format = item.find('.property-format').val()?.toString()
        const unit = item.find('.property-unit').val()?.toString()
        const perms = selectedValues(item, '.property-perms')
        const ev = item.find('.property-ev').prop('checked')
        const description = item.find('.property-description').val()?.toString()
        const minValue = item.find('.property-minValue').val()?.toString()
        const maxValue = item.find('.property-maxValue').val()?.toString()
        const minStep = item.find('.property-minStep').val()?.toString()
        const maxLen = item.find('.property-maxLen').val()?.toString()
        const maxDataLen = item.find('.property-maxDataLen').val()?.toString()
        const validValues = item.find('.property-validValues').val()?.toString()
        const validValueRangesMin = item
            .find('.property-validValueRanges')
            .slider('values', 0)
        const validValueRangesMax = item
            .find('.property-validValueRanges')
            .slider('values', 1)
        const validValueRanges =
            validValueRangesMin && validValueRangesMax
                ? [validValueRangesMin, validValueRangesMax]
                : undefined
        const adminOnlyAccess = selectedValues(
            item,
            '.property-adminOnlyAccess'
        )
        customCharacteristics.push({
            name,
            UUID,
            format,
            unit,
            perms,
            ev,
            description,
            minValue,
            maxValue,
            minStep,
            maxLen,
            maxDataLen,
            validValues,
            validValueRanges,
            adminOnlyAccess,
        })
    })

    nrchkbConfig.customCharacteristics = customCharacteristics

    $.ajax({
        type: 'POST',
        url: 'nrchkb/config',
        dataType: 'json',
        data: { customCharacteristics },
    })
}
