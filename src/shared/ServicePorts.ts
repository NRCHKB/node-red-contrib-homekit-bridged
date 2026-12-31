export function portsFor(node: { outputMode?: string; serviceName?: string }) {
    const ports = ['events']
    if (node.outputMode === 'legacy') ports.push('set')
    if (node.serviceName === 'Camera') ports.push('snapshot')
    return ports
}
