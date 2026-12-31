# Service 2 plugin lifecycle

An inline plugin exports `metadata` and `factory` from `src/plugins/embedded/<directory>/plugin.ts`. After a clean build the embedded loader discovers each direct child with a compiled `plugin.js`. Choose a stable ID of the form `packageName:pluginName` in both modes. The existing camera adapters retain their explicit registrations.

To publish separately, provide a package manifest and a Node-RED entry under `node-red.plugins`. That entry calls `RED.plugins.registerPlugin(metadata.id, { type: 'nrchkb-homekit-plugin', metadata, factory })`. Keep source, build settings, README and tests in the same folder. Move the folder out and rebuild the host before installing the external copy. The child host resolves external plugin entries from the installed manifest.

## Runtime

The host calls `factory.attach(context)` during service construction. It expects a HAP service or a promise of one. Existing plugins may ignore `context.runtime`. See [the public types](../src/plugins/registry/types.ts) for the full contract.

- Use `runtime.storagePath()` as the root of a private data directory. Use `runtime.warn` and `runtime.error` for diagnostics. Check `runtime.closing` after asynchronous setup.
- Call `runtime.register(hooks)` once per plugin ID on a service node. Register cleanup before allocating timers or listeners.
- `servicesChanged()` runs after Service 2 characteristic setup and linked service removal. Reconcile subscriptions across the attached accessory here. `unavailable(characteristic)` signals an explicit NO_RESPONSE input.
- Set `metadata.capabilities.commands` to `true` and register `input(command, signal)` to accept flow commands. Validate the command inside the plugin. Return a result or a promise, and throw to report failure. Use the supplied `AbortSignal` to cancel work on timeout or detach. Use serializable values for commands and replies in isolated hosts.
- `admin(command)` receives editor requests only for this node and plugin ID. Validate all requests inside the plugin. The host requires `nrchkb.write` and routes isolated instances through the same command interface.
- `detach(removed)` runs after unregistration on close or setup failure. Remove services, unsubscribe, clear timers and await pending writes. The host waits for cleanup and reports errors.

## Flow commands

Send commands to the Service 2 node that owns the plugins. Use the full registered ID as the key. A message can include one command per plugin and an optional characteristic payload. The node's topic filter applies to the whole message.

```js
msg.payload = { On: true }
msg.nrchkb = {
    plugins: {
        'example-package:guard': { order: -10, command: { check: true } },
        'example-package:monitor': {
            order: 10,
            onError: 'continue',
            timeout: 5000,
            command: { stats: true },
        },
    },
}
return msg
```

The host checks every target and command envelope before executing anything. An unknown ID, a missing `command`, an unsupported envelope field or invalid execution settings reject the whole message through Node-RED's error handler. Plugin-specific validation runs when the command executes.

| Field     | Default  | Behavior                                                                                                                                    |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `order`   | `100`    | Finite nonzero number. Negative values run before characteristic updates, positive values after. Equal priorities follow declaration order. |
| `onError` | `'stop'` | Stop remaining steps on failure or use `'continue'` to proceed. Completed changes remain in effect.                                         |
| `timeout` | `10000`  | Integer milliseconds from 100 to 60000 per command. A timeout follows `onError`. Late results are ignored. Cancellation is cooperative.     |

Steps run sequentially within a message. The host waits for HAP write callbacks at order zero. An unsupported characteristic, expired callback or failed write stops later commands and marks them as skipped. Completed writes are not rolled back. Omit `msg.payload` to run commands alone. Messages without `msg.nrchkb.plugins` use regular Service 2 processing.

Attaching a command-capable plugin appends one **Plugin results** output after the event and camera outputs. It sends one combined reply, preserving the original payload and unrelated fields. The host removes `msg.nrchkb.plugins` and writes each result to `msg.nrchkb.results[pluginId]`.

- Success returns `{ success: true, data }`.
- Failure returns `{ success: false, error }` and reports the error to Node-RED.
- Commands skipped after a failure also have `skipped: true`.

Avoid wiring replies back to the same input because any preserved characteristic payload would run again.

## Editor actions

Section metadata can set `collapsed` to a boolean to create a disclosure. Omit it for a plain section. An optional `editor.actions` block declares a title, an optional `itemsKey` and buttons. A button declares a label, action string, optional confirmation prompt and optional file mode.

The editor sends `{action, confirm}` and displays the returned `message` as text. For download it requests pages with an offset and expects `{filename, revision, total, items, attributes}`. The resulting JSON combines attributes with the collected items under the configured key. For upload, each request includes `data` with at most 500 items and the other JSON properties. Commands operate on the deployed instance.

A package may supply a `switch-test.json` scenario to run the shared bridge, standalone, message and redeployment tests. Package-local unit tests use the `.test.ts` suffix and are excluded from the runtime build.
