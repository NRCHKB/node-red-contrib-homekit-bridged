import type { TelemetryScopes } from '../../lib/telemetry/types'
import { SCOPE_ITEMS } from './telemetry-state'
export function renderTelemetry(
    container: JQuery,
    updateApproveButton: () => void,
    updatePreview: () => void,
    saveConsent: (scopes: TelemetryScopes) => void,
    getSelectedScopes: () => TelemetryScopes
) {
    const sectionEl = $('<details/>', {
        class: 'nrchkb-section nrchkb-telemetry-section',
        open: false,
    }).appendTo(container)

    const summaryLabelEl = $('<span/>', {
        text: 'Help make NRCHKB better (Optional)',
    })
    $('<summary/>')
        .append($('<i/>', { class: 'fa fa-bar-chart' }))
        .append(' ')
        .append(summaryLabelEl)
        .appendTo(sectionEl)

    const body = $('<div/>', { class: 'nrchkb-section-body' }).appendTo(
        sectionEl
    )
    $('<p/>', {
        class: 'nrchkb-telemetry-intro',
        text: 'Share selected usage statistics with a random installation ID. Off by default.',
    }).appendTo(body)

    const shortcuts = $('<div/>', {
        class: 'nrchkb-telemetry-shortcuts',
    }).appendTo(body)
    for (const checked of [true, false]) {
        if (!checked) $('<span/>', { text: '·' }).appendTo(shortcuts)
        $('<button/>', {
            type: 'button',
            class: 'nrchkb-telemetry-link',
            text: checked ? 'Select all' : 'Clear all',
        })
            .on('click', () => {
                for (const input of Object.values(checkboxes))
                    if (input && !input.prop('disabled'))
                        input.prop('checked', checked)
                updateApproveButton()
                updatePreview()
            })
            .appendTo(shortcuts)
    }
    const list = $('<div/>', { class: 'nrchkb-telemetry-list' }).appendTo(body)
    const checkboxes: Partial<Record<keyof TelemetryScopes, JQuery>> = {}
    SCOPE_ITEMS.forEach(function (item) {
        const inputId = 'nrchkb-telemetry-cb-' + item.key
        const row = $('<div/>', {
            class: 'nrchkb-telemetry-item',
            title: item.tooltip,
        }).appendTo(list)
        const input = $('<input/>', {
            id: inputId,
            type: 'checkbox',
            class: 'nrchkb-telemetry-cb',
            'data-scope': item.key,
        })
            .on('change', function () {
                updateApproveButton()
                updatePreview()
            })
            .appendTo(row)
        checkboxes[item.key] = input
        const label = $('<label/>', { for: inputId }).appendTo(row)
        $('<strong/>', { text: item.title }).appendTo(label)
        $('<span/>', {
            class: 'nrchkb-telemetry-item-desc',
            text: item.desc,
        }).appendTo(label)
    })

    const previewDetails = $('<details/>', {
        class: 'nrchkb-telemetry-preview',
    }).appendTo(body)
    $('<summary/>', { text: 'Preview selected data' }).appendTo(previewDetails)
    const previewEl = $('<pre/>', {
        text: 'Nothing will be sent (telemetry is off).',
    }).appendTo(previewDetails)
    previewDetails.on('toggle', updatePreview)

    const actions = $('<div/>', {
        class: 'nrchkb-telemetry-actions',
    }).appendTo(body)
    const declineBtn = $('<button/>', {
        type: 'button',
        class: 'nrchkb-telemetry-btn-secondary',
        text: 'No thanks',
        disabled: true,
    })
        .on('click', function () {
            const allFalse = {} as TelemetryScopes
            SCOPE_ITEMS.forEach(function (item) {
                allFalse[item.key] = false
            })
            saveConsent(allFalse)
        })
        .appendTo(actions)

    const approveBtn = $('<button/>', {
        type: 'button',
        class: 'nrchkb-telemetry-btn-primary',
        text: 'Approve & Save',
        disabled: true,
    })
        .on('click', function () {
            saveConsent(getSelectedScopes())
        })
        .appendTo(actions)

    const statusMsgEl = $('<p/>', {
        class: 'nrchkb-telemetry-status',
        'aria-live': 'polite',
    }).appendTo(body)
    $('<p/>', {
        class: 'nrchkb-telemetry-footer',
        text: 'Reports go to eu.i.posthog.com at most once a day. Rates require 24 hours of approved activity.',
    }).appendTo(body)

    return {
        sectionEl,
        summaryLabelEl,
        checkboxes,
        previewEl,
        statusMsgEl,
        approveBtn,
        declineBtn,
    }
}
