import { portsFor } from '../../shared/ServicePorts'
import { pluginData, type ServiceNode, slots as slotNames } from './types'

export { portsFor }

export function saveOutputs(node: ServiceNode) {
    const newService = !node.serviceName
    const previousPorts = portsFor(node)
    const hadCommands = node.outputs > previousPorts.length
    node.serviceName = String(
        $('#node-input-serviceName option:selected').val() ?? ''
    )
    node.outputMode = String($('#node-input-outputMode').val() || 'events')
    // Node-RED applies matching inputs after oneditsave and tracks config
    // references. Skip empty defaults that were absent in imported flows.
    const pluginsInput = $('#node-input-plugins')
    const hasCommands = pluginData(pluginsInput, 'hasCommands')
    const slots: string[] = []
    const plugins = pluginsInput.val() || '[]'
    const original =
        typeof node.plugins === 'string'
            ? node.plugins
            : JSON.stringify(node.plugins || [])
    let pluginsChanged = plugins !== original
    if (!pluginsChanged) {
        pluginsInput.remove()
    }
    for (const slot of slotNames) {
        const input = $('#node-input-' + slot)
        const value = String(input.val() ?? '')
        const selected =
            !value || value === '_ADD_' || value === '_NONE_' ? '' : value
        if (selected) slots.push(selected)
        if (!selected && !node[slot]) {
            input.remove()
        } else if (selected !== node[slot]) {
            input.val(selected)
            pluginsChanged = true
        }
    }
    if (newService || pluginsChanged) {
        node.pluginSetupComplete = true
    }
    const ports = portsFor(node)
    // Preserve a saved output if Done precedes the metadata response.
    const commands = hasCommands ? hasCommands(plugins, slots) : hadCommands
    if (hadCommands) previousPorts.push('plugins')
    if (commands) ports.push('plugins')
    if (!newService && previousPorts.join() !== ports.join()) {
        // Node-RED uses an output map to move existing wires when ports shift.
        const map: Record<string, number> = {}
        previousPorts.forEach((name, i) => {
            map[i] = ports.indexOf(name)
        })
        ports.forEach((name, i) => {
            if (!previousPorts.includes(name)) map[name] = i
        })
        $('<input/>', { type: 'hidden', id: 'node-input-outputs' })
            .val(JSON.stringify(map))
            .appendTo('#dialog-form')
    }
    node.outputs = ports.length
}
