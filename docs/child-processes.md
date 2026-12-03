# Isolated Bridge and Standalone processes

Open a **Bridge** or **Standalone Accessory** configuration node, expand the
**Runtime** section immediately below **Network & Advertising**, and enable
**Run in separate process**. Deploy to apply. It is disabled by default; older
flows keep running in the Node-RED process.

Each opted-in host gets one supervised Node.js child. Its HAP server, NRCHKB
service handlers, Adaptive Lighting controllers, and attached integrations run
in that child. Other Node-RED nodes and flows stay in the parent and exchange
messages with the host over IPC. Legacy Service, Service2 event/legacy output,
linked services, GET callbacks, setup messages, and Status nodes use the same
handlers and message formats as the shared-process mode.

This isolates HAP processing and plugin work, and allows different hosts to use
different CPU cores. A cached GET can be answered while the parent event loop is
busy. A flow-dependent GET still waits for its Node-RED flow and device: moving
the host cannot remove that wait. IPC and extra processes add overhead and
memory use; measure the result on the actual workload.

## Identity, storage, and lifecycle

The option does not change the host or accessory UUIDs, bridge username, PIN,
or persistence location. Keep the same node IDs and identity fields. Pairing,
identifier caches, and controller storage remain in the existing
`<userDir>/homekit-persist` directory, with only one process owning each host at
a time. On a graceful return to the parent, that host's cached persistence is
refreshed from disk. Do not run copies of the same host simultaneously.

Unexpected child exits restart only that host, with a backoff from one second
up to 30 seconds. The supervisor restores the latest received characteristic
cache and accepted setup configuration. That cache is last-known state, not a
new reading from the physical device. Requests active at a crash are lost;
HomeKit must retry them. Persisted pairings and Adaptive Lighting checkpoints
use the normal HAP storage behavior.

Deploy and shutdown request graceful cleanup and unpublication. A child that
does not stop within ten seconds is terminated, with a diagnostic. A child also
cleans up if its parent disconnects. No separate terminal window is opened.
Startup or plugin errors are reported in Node-RED; there is no automatic fallback
to publishing a second copy in the parent.

Input queues and IPC buffers are bounded. Messages queued during startup or
restart retain their order within a host. Node.js advanced serialization retains
Buffers and ordinary structured message data. Functions and live runtime
objects cannot cross the process boundary. Status queries read the current child
service rather than treating its editor-side mirror as authoritative.

The bundled plugin config nodes and their credentials are reconstructed in the
worker through private IPC; credentials are not written to
temporary files or command-line arguments. External plugins must load through their
package's Node-RED plugin entry point and use the NRCHKB plugin attachment API.
Plugins requiring arbitrary Node-RED internals or unsupported config-node types
need an adapter before they can run in the worker. Errors are reported rather
than serializing factory functions or silently moving that plugin to the parent.
Hardware camera and UniFi behavior still needs acceptance testing on the target
installation.
