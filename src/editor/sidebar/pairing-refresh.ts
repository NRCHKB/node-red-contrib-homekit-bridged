export function pairingRefresh<Host, State, Options = undefined>(
    load: (host: Host) => Promise<State>,
    render: (
        results: { hostNode: Host; hostState: State }[],
        options: Options | undefined
    ) => void
) {
    let revision = 0
    return async (hosts: Host[], options?: Options) => {
        const current = ++revision
        const results = await Promise.all(
            hosts.map(async (hostNode) => ({
                hostNode,
                hostState: await load(hostNode),
            }))
        )
        if (current === revision) render(results, options)
    }
}
