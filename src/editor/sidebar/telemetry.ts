import type {
    TelemetryPayload,
    TelemetryScopes,
} from '../../lib/telemetry/types'
import { NRCHKB_NODE_TYPES } from '../../shared/NodeTypes'
import { request } from '../request'
import { renderTelemetry } from './telemetry-renderer'
import {
    type ConsentStatus,
    isConsentStatus,
    SCOPE_ITEMS,
    telemetryActionState,
} from './telemetry-state'
export function createTelemetry() {
    let currentStatus: ConsentStatus | undefined
    let autoPromptChecked = false
    let sectionEl: JQuery
    let summaryLabelEl: JQuery
    let checkboxes: Partial<Record<keyof TelemetryScopes, JQuery>> = {}
    let previewEl: JQuery
    let statusMsgEl: JQuery
    let approveBtn: JQuery
    let declineBtn: JQuery

    const hasAnyNrchkbNode = function () {
        let found = false
        if (!RED.nodes || typeof RED.nodes.eachNode !== 'function') {
            return false
        }
        RED.nodes.eachNode(function (node) {
            if (!found && NRCHKB_NODE_TYPES.has(node.type)) {
                found = true
            }
        })
        if (found) {
            return true
        }
        if (typeof RED.nodes.eachConfig === 'function') {
            RED.nodes.eachConfig(function (node) {
                if (!found && NRCHKB_NODE_TYPES.has(node.type)) {
                    found = true
                }
            })
        }
        return found
    }

    const getSelectedScopes = function () {
        const scopes = {} as TelemetryScopes
        SCOPE_ITEMS.forEach(function (item) {
            scopes[item.key] = Boolean(checkboxes[item.key]?.prop('checked'))
        })
        return scopes
    }

    const updateApproveButton = function () {
        if (!approveBtn) {
            return
        }
        const { decided, hasChecked, disabled } = telemetryActionState(
            currentStatus,
            getSelectedScopes()
        )
        declineBtn?.toggle(!decided)
        approveBtn
            .toggleClass('nrchkb-telemetry-btn-primary', !decided || hasChecked)
            .toggleClass(
                'nrchkb-telemetry-btn-secondary',
                decided && !hasChecked
            )
            .toggleClass('nrchkb-telemetry-btn-full', decided)
            .text(
                decided
                    ? hasChecked
                        ? 'Approve selected & Save'
                        : 'No thanks'
                    : 'Approve & Save'
            )
            .prop('disabled', disabled)
    }

    let previewRevision = 0
    const updatePreview = function () {
        const revision = ++previewRevision
        if (!previewEl || !previewEl.parent().prop('open')) return
        const scopes = getSelectedScopes()
        if (!Object.values(scopes).some(Boolean)) {
            previewEl.text('Nothing will be sent (telemetry is off).')
            return
        }
        previewEl.text('Loading preview…')
        request<TelemetryPayload | null>({
            url: 'nrchkb/telemetry/preview',
            method: 'POST',
            contentType: 'application/json',
            data: JSON.stringify({ scopes }),
            dataType: 'json',
        }).then(
            function (payload) {
                if (revision !== previewRevision) return
                previewEl.text(
                    payload
                        ? JSON.stringify(payload, null, 2)
                        : 'Message rates require a full day of approved activity.'
                )
            },
            function () {
                if (revision === previewRevision)
                    previewEl.text('Unable to load preview.')
            }
        )
    }

    const applyStatus = function (data: unknown) {
        if (!isConsentStatus(data)) {
            currentStatus = undefined
            updateApproveButton()
            declineBtn?.prop('disabled', true)
            statusMsgEl?.text(
                'Invalid telemetry response. Reload the editor to review your settings.'
            )
            return false
        }
        if (currentStatus && data.revision < currentStatus.revision)
            return false
        currentStatus = data
        const canWrite = Boolean(data && data.hasWritePermission)
        const anySavedOn = SCOPE_ITEMS.some(function (item) {
            return Boolean(data && data.scopes && data.scopes[item.key])
        })
        SCOPE_ITEMS.forEach(function (item) {
            if (!checkboxes[item.key]) {
                return
            }
            const checked = Boolean(
                data && data.scopes && data.scopes[item.key]
            )
            checkboxes[item.key]?.prop('checked', checked)
            checkboxes[item.key]?.prop('disabled', !canWrite)
        })
        if (declineBtn) {
            declineBtn.prop('disabled', !canWrite)
        }
        if (summaryLabelEl) {
            if (data?.decisionMade) {
                const count = SCOPE_ITEMS.filter(function (item) {
                    return Boolean(data.scopes && data.scopes[item.key])
                }).length
                summaryLabelEl.text(
                    anySavedOn
                        ? 'Telemetry (On — ' +
                              count +
                              '/' +
                              SCOPE_ITEMS.length +
                              ')'
                        : 'Telemetry (Off)'
                )
            } else {
                summaryLabelEl.text('Help make NRCHKB better (Optional)')
            }
        }
        if (statusMsgEl) {
            if (!canWrite) {
                statusMsgEl.text(
                    'Read-only access: saving requires nrchkb.write.'
                )
            } else if (data?.decisionMade && data.needsPrompt) {
                statusMsgEl.text(
                    'Your saved choices still apply. New categories are off until you approve them.'
                )
            } else if (data?.decisionMade) {
                statusMsgEl.text(
                    anySavedOn
                        ? 'Saved — telemetry is enabled.'
                        : 'Saved — telemetry is off.'
                )
            } else {
                statusMsgEl.text('')
            }
        }
        if (sectionEl) {
            sectionEl.prop('open', Boolean(data && data.needsPrompt))
        }
        updateApproveButton()
        updatePreview()

        if (
            !autoPromptChecked &&
            data &&
            data.needsPrompt &&
            canWrite &&
            hasAnyNrchkbNode() &&
            RED.sidebar
        ) {
            autoPromptChecked = true
            RED.sidebar.show('nrchkb')
        }
        return true
    }

    const fetchStatus = function () {
        return request<unknown>({
            url: 'nrchkb/telemetry/status',
            method: 'GET',
            dataType: 'json',
        }).then(
            function (data) {
                if (!applyStatus(data)) return null
                return data
            },
            function () {
                if (statusMsgEl) {
                    statusMsgEl.text('Unable to load telemetry settings.')
                }
                return null
            }
        )
    }

    const saveConsent = function (scopes: TelemetryScopes) {
        if (!currentStatus?.hasWritePermission) return
        if (approveBtn) approveBtn.prop('disabled', true)
        if (declineBtn) declineBtn.prop('disabled', true)
        return request<unknown>({
            url: 'nrchkb/telemetry/consent',
            method: 'POST',
            contentType: 'application/json',
            dataType: 'json',
            data: JSON.stringify({
                scopes,
                expectedRevision: currentStatus.revision,
            }),
        }).then(
            function (data) {
                if (!applyStatus(data)) return null
                sectionEl?.prop('open', false)
                RED.notify('Telemetry settings saved.', 'success')
                return data
            },
            function (xhr) {
                if (xhr.status === 409 && isConsentStatus(xhr.responseJSON)) {
                    applyStatus(xhr.responseJSON)
                    RED.notify(
                        'Telemetry preferences changed in another tab. Please review them.',
                        'warning'
                    )
                    return
                }
                updateApproveButton()
                if (declineBtn) declineBtn.prop('disabled', false)
                if (statusMsgEl) {
                    statusMsgEl.text('Failed to save telemetry preferences.')
                }
                return null
            }
        )
    }

    const mount = function (container: JQuery) {
        RED.comms.subscribe(
            'nrchkb/telemetry/updated',
            function (_topic, message) {
                if (!currentStatus || message.revision > currentStatus.revision)
                    fetchStatus()
            }
        )
        ;({
            sectionEl,
            summaryLabelEl,
            checkboxes,
            previewEl,
            statusMsgEl,
            approveBtn,
            declineBtn,
        } = renderTelemetry(
            container,
            updateApproveButton,
            updatePreview,
            saveConsent,
            getSelectedScopes
        ))
        updateApproveButton()
        fetchStatus()
    }

    return {
        fetchStatus,
        mount,
    }
}
