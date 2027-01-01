export type CustomCharacteristic = {
    name?: string
    UUID?: string
    format?: string
    unit?: string
    perms?: string[]
    ev?: boolean
    adminOnlyAccess?: string[]
    validValueRanges?: number[]
} & Partial<Record<(typeof fields)[number][0], string | number>>
const fields = [
    ['description', 'fa-align-left', 'description', 'Description', 'text'],
    [
        'minValue',
        'fa-sort-numeric-asc',
        'minimumValue',
        'Minimum Value',
        'number',
    ],
    [
        'maxValue',
        'fa-sort-numeric-desc',
        'maximumValue',
        'Maximum Value',
        'number',
    ],
    ['minStep', 'fa-step-forward', 'minimumStep', 'Minimum Step', 'number'],
    ['maxLen', 'fa-text-width', 'maximumLength', 'Maximum Length', 'number'],
    [
        'maxDataLen',
        'fa-database',
        'maximumDataLength',
        'Maximum Data Length',
        'number',
    ],
    ['validValues', 'fa-check-square-o', 'validValues', 'Valid Values', 'text'],
] as const
function uuidv4() {
    if (crypto.randomUUID) return crypto.randomUUID()
    // Node-RED editors served over plain HTTP may lack randomUUID.
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (digit) =>
        (
            Number(digit) ^
            (crypto.getRandomValues(new Uint8Array(1))[0] &
                (15 >> (Number(digit) / 4)))
        ).toString(16)
    )
}
export function renderCharacteristic(
    container: JQuery,
    i: number,
    opt: CustomCharacteristic
) {
    $('.properties-accordion').accordion('option', 'active', false)

    const { name, UUID, ...props } = opt

    container.addClass('nrchkb-characteristic-item')

    const fragment = document.createDocumentFragment()
    const row1 = $('<div/>', { class: 'nrchkb-characteristic-row' }).appendTo(
        fragment
    )
    const row2 = $('<div/>', { class: 'nrchkb-characteristic-row' }).appendTo(
        fragment
    )
    const row3 = $('<div/>', {
        class: 'nrchkb-characteristic-fields',
    }).appendTo(fragment)
    const fieldIdPrefix = 'node-input-customCharacteristic-' + i + '-'
    const createFieldId = function (name: string) {
        return fieldIdPrefix + name
    }
    const setIconLabelText = function (
        target: JQuery,
        iconClass: string,
        text: string
    ) {
        target.empty()
        $('<i/>', { class: 'fa ' + iconClass }).appendTo(target)
        target.append(document.createTextNode(' ' + text))
    }
    const createPropertyLabel = function (
        attrs: Record<string, string>,
        iconClass: string,
        text: string
    ) {
        const label = $('<label/>', attrs)
        setIconLabelText(label, iconClass, text)
        return label
    }

    const uuidFieldId = createFieldId('uuid')
    const uuidLabel = $('<label/>', {
        class: 'nrchkb-characteristic-label',
        for: uuidFieldId,
        required: 'required',
    }).appendTo(row1)
    setIconLabelText(uuidLabel, 'fa-key', 'UUID')
    $('<input/>', { class: 'property-uuid', id: uuidFieldId, type: 'text' })
        .val(UUID || uuidv4())
        .appendTo(row1)

    const nameFieldId = createFieldId('name')
    const nameLabel = $('<label/>', {
        class: 'nrchkb-characteristic-label',
        for: nameFieldId,
        required: 'required',
    }).appendTo(row2)
    setIconLabelText(nameLabel, 'fa-tag', nrchkbText('common.name', 'Name'))
    $('<input/>', { class: 'property-name', id: nameFieldId, type: 'text' })
        .val(name ?? '')
        .appendTo(row2)

    const accordion = $('<div/>', { class: 'properties-accordion' }).appendTo(
        row3
    )

    $('<h3/>')
        .append(
            $('<i/>', { class: 'fa fa-sliders' }),
            document.createTextNode(
                ' ' +
                    nrchkbText('customCharacteristics.properties', 'Properties')
            )
        )
        .appendTo(accordion)

    const properties = $('<div/>', { class: 'properties' }).appendTo(accordion)

    const formatRow = $('<div/>', { class: 'form-row' }).appendTo(properties)
    const formatFieldId = createFieldId('format')
    createPropertyLabel(
        {
            class: 'nrchkb-characteristic-property-label',
            for: formatFieldId,
        },
        'fa-code',
        nrchkbText('customCharacteristics.formatRequired', 'Format *')
    ).appendTo(formatRow)
    const formatInput = $('<select/>', {
        class: 'property-format',
        id: formatFieldId,
        required: 'required',
    }).appendTo(formatRow)
    $('<option/>')
        .val('')
        .text(nrchkbText('common.choose', 'Choose...'))
        .appendTo(formatInput)
    $('<option/>').val('bool').text('BOOL').appendTo(formatInput)
    $('<option/>').val('int').text('INT').appendTo(formatInput)
    $('<option/>').val('float').text('FLOAT').appendTo(formatInput)
    $('<option/>').val('string').text('STRING').appendTo(formatInput)
    $('<option/>').val('uint8').text('UINT8').appendTo(formatInput)
    $('<option/>').val('uint16').text('UINT16').appendTo(formatInput)
    $('<option/>').val('uint32').text('UINT32').appendTo(formatInput)
    $('<option/>').val('uint64').text('UINT64').appendTo(formatInput)
    $('<option/>').val('data').text('DATA').appendTo(formatInput)
    $('<option/>').val('tlv8').text('TLV8').appendTo(formatInput)
    $('<option/>').val('array').text('ARRAY').appendTo(formatInput)
    $('<option/>').val('dict').text('DICTIONARY').appendTo(formatInput)
    formatInput.val(props.format ?? '')

    const unitRow = $('<div/>', { class: 'form-row' }).appendTo(properties)
    const unitFieldId = createFieldId('unit')
    createPropertyLabel(
        {
            class: 'nrchkb-characteristic-property-label',
            for: unitFieldId,
        },
        'fa-balance-scale',
        nrchkbText('customCharacteristics.unit', 'Unit')
    ).appendTo(unitRow)
    const unitSelect = $('<select/>', {
        class: 'property-unit',
        id: unitFieldId,
    }).appendTo(unitRow)
    $('<option/>')
        .val('')
        .text(nrchkbText('common.choose', 'Choose...'))
        .appendTo(unitSelect)
    $('<option/>').val('celsius').text('CELSIUS').appendTo(unitSelect)
    $('<option/>').val('percentage').text('PERCENTAGE').appendTo(unitSelect)
    $('<option/>').val('arcdegrees').text('ARC_DEGREE').appendTo(unitSelect)
    $('<option/>').val('lux').text('LUX').appendTo(unitSelect)
    $('<option/>').val('seconds').text('SECONDS').appendTo(unitSelect)
    unitSelect.val(props.unit ?? '')

    const permsRow = $('<div/>', { class: 'form-row' }).appendTo(properties)
    const permsFieldId = createFieldId('perms')
    createPropertyLabel(
        {
            class: 'nrchkb-characteristic-property-label',
            for: permsFieldId,
        },
        'fa-lock',
        nrchkbText('customCharacteristics.permissions', 'Permissions')
    ).appendTo(permsRow)
    const permsSelect = $('<select/>', {
        class: 'property-perms',
        id: permsFieldId,
        multiple: 'multiple',
    }).appendTo(permsRow)
    $('<option/>').val('pr').text('PAIRED_READ / READ').appendTo(permsSelect)
    $('<option/>').val('pw').text('PAIRED_WRITE / WRITE').appendTo(permsSelect)
    $('<option/>').val('ev').text('NOTIFY / EVENTS').appendTo(permsSelect)
    $('<option/>')
        .val('aa')
        .text('ADDITIONAL_AUTHORIZATION')
        .appendTo(permsSelect)
    $('<option/>').val('tw').text('TIMED_WRITE').appendTo(permsSelect)
    $('<option/>').val('hd').text('HIDDEN').appendTo(permsSelect)
    $('<option/>').val('wr').text('WRITE_RESPONSE').appendTo(permsSelect)
    permsSelect.val(props.perms ?? '')

    const evRow = $('<div/>', { class: 'form-row' }).appendTo(properties)
    const evFieldId = createFieldId('ev')
    createPropertyLabel(
        {
            class: 'nrchkb-characteristic-property-label',
            for: evFieldId,
        },
        'fa-bell-o',
        nrchkbText(
            'customCharacteristics.eventNotifications',
            'Event Notifications'
        )
    ).appendTo(evRow)
    $('<input/>', {
        class: 'property-ev',
        id: evFieldId,
        type: 'checkbox',
        checked: props.ev,
    }).appendTo(evRow)

    for (const [key, icon, label, fallback, type] of fields) {
        const row = $('<div/>', { class: 'form-row' }).appendTo(properties)
        const id = createFieldId(key)
        createPropertyLabel(
            { class: 'nrchkb-characteristic-property-label', for: id },
            icon,
            nrchkbText('customCharacteristics.' + label, fallback)
        ).appendTo(row)
        $('<input/>', { class: 'property-' + key, id, type })
            .appendTo(row)
            .val(props[key] ?? '')
    }
    const validValueRangesRow = $('<div/>', { class: 'form-row' }).appendTo(
        properties
    )
    const validValueRangesFieldId = createFieldId('validValueRanges')
    const validValueRangesLabelId = validValueRangesFieldId + '-label'
    const validValueRangesLabel = createPropertyLabel(
        {
            class: 'nrchkb-characteristic-property-label property-validValueRanges-label',
            id: validValueRangesLabelId,
        },
        'fa-sliders',
        nrchkbText(
            'customCharacteristics.validValueRanges',
            'Valid Value Ranges'
        )
    ).appendTo(validValueRangesRow)
    const validValueRangesSlider = $('<div/>', {
        class: 'property-validValueRanges',
        id: validValueRangesFieldId,
        'aria-labelledby': validValueRangesLabelId,
        type: 'text',
    }).appendTo(validValueRangesRow)

    validValueRangesSlider.slider({
        range: true,
        min: 0,
        max: 500,
        values: props.validValueRanges,
        slide: function (_event, ui) {
            setIconLabelText(
                validValueRangesLabel,
                'fa-sliders',
                nrchkbText(
                    'customCharacteristics.validValueRanges',
                    'Valid Value Ranges'
                ) +
                    ': [' +
                    ui.values[0] +
                    ', ' +
                    ui.values[1] +
                    ']'
            )
        },
    })
    validValueRangesSlider
        .find('.ui-slider-handle')
        .attr('aria-labelledby', validValueRangesLabelId)
    setIconLabelText(
        validValueRangesLabel,
        'fa-sliders',
        nrchkbText(
            'customCharacteristics.validValueRanges',
            'Valid Value Ranges'
        ) +
            ': [' +
            validValueRangesSlider.slider('values', 0) +
            ', ' +
            validValueRangesSlider.slider('values', 1) +
            ']'
    )

    const adminOnlyAccessRow = $('<div/>', { class: 'form-row' }).appendTo(
        properties
    )
    const adminOnlyAccessFieldId = createFieldId('adminOnlyAccess')
    createPropertyLabel(
        {
            class: 'nrchkb-characteristic-property-label',
            for: adminOnlyAccessFieldId,
        },
        'fa-user-secret',
        nrchkbText('customCharacteristics.adminOnlyAccess', 'Admin Only Access')
    ).appendTo(adminOnlyAccessRow)
    const adminOnlyAccessSelect = $('<select/>', {
        class: 'property-adminOnlyAccess',
        id: adminOnlyAccessFieldId,
        multiple: 'multiple',
    }).appendTo(adminOnlyAccessRow)
    $('<option/>').val(0).text('READ').appendTo(adminOnlyAccessSelect)
    $('<option/>').val(1).text('WRITE').appendTo(adminOnlyAccessSelect)
    $('<option/>').val(2).text('NOTIFY').appendTo(adminOnlyAccessSelect)
    adminOnlyAccessSelect.val(props.adminOnlyAccess ?? '')

    accordion.accordion({
        collapsible: true,
        active: 'UUID' in opt ? false : 0,
        heightStyle: 'content',
    })

    container[0].appendChild(fragment)
}
