import { factory, metadata } from './index'

type Host = {
    plugins: { registerPlugin: (id: string, definition: unknown) => void }
}
export = (RED: Host) =>
    RED.plugins.registerPlugin(metadata.id, {
        type: 'nrchkb-homekit-plugin',
        metadata,
        factory,
    })
