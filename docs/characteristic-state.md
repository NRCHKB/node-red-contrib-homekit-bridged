# Characteristic properties and startup

In **Service** or **Service 2**, open **Characteristic Properties** above **Advanced Behavior**. The count shows how many characteristics have entries in the node’s configuration. Required characteristics appear in both visual views even when the count is zero.

## Choose a startup policy

Each characteristic can start differently. The policy applies when the node creates a new HomeKit service.

| Basic                 | Advanced | Manual `startup`      | Behavior                                                                                               |
| --------------------- | -------- | --------------------- | ------------------------------------------------------------------------------------------------------ |
| Normal                | Normal   | `"normal"` or omitted | Keep the existing behavior. This is the default.                                                       |
| Set initial value     | Default  | `"default"`           | Start with the specified `defaultValue`.                                                               |
| Restore last value    | Restore  | `"restore"`           | Use the last valid saved value, then the optional `defaultValue` fallback, then normal initialization. |
| Wait for first update | Wait     | `"wait"`              | Report a communication failure on reads until Node-RED supplies a valid value for this characteristic. |

Only **Restore** saves state. **Default** and **Restore** initialize the HomeKit cache silently, without sending commands to the device. On a partial deploy, a reused characteristic keeps its live state if its identity, policy and default are unchanged and its value is still valid or it is still waiting. A newly created service applies its startup policies, including after child process recovery.

**Wait** still forwards HomeKit writes to the flow. A write alone does not enable reads. Send a valid update in `msg.payload`, even if the value has not changed. There is no timeout. Apple Home may show the accessory as unresponsive until the update arrives.

## Try the example

Import [02 - Characteristic Startup](../examples/switch/02%20-%20Characteristic%20Startup.json) from the **switch** examples. Set a unique bridge PIN before deploying. Click all three Inject buttons, allow the values to be saved, then restart Node-RED. The Inject nodes run only when clicked.

| Service         | After restart, before clicking Inject again                                                        |
| --------------- | -------------------------------------------------------------------------------------------------- |
| Remember switch | Restores the switch to On. If no valid saved value exists, the fallback is Off.                    |
| Mixed lamp      | Restores the lamp to On and starts at 75% brightness, even though the injected brightness was 42%. |
| Wait for sensor | Reads fail until you inject `{"CurrentTemperature":21.5}` again.                                   |

## Edit characteristic properties

All three tabs share `characteristicProperties`. Switching tabs leaves the stored text unchanged. When you reopen the node, the editor chooses a view from the configuration. It does not remember the last tab you clicked.

### Basic

- Required switches are on and locked. Enable an optional characteristic to expose it to HomeKit. The **Optional** list starts collapsed when more than five unused options remain.
- Hover over a friendly name to see its exact `msg.payload` key. Choose **Set initial value** for a dropdown, number with units or text field, depending on the characteristic.
- **Additional** lists configured characteristics outside the service’s required and optional lists. The gear opens the corresponding row in **Advanced**. Read-only settings link to the editor that can change them.
- Changing startup preserves unrelated overrides. Basic asks before discarding a hidden fallback or removing a characteristic with advanced settings.

### Advanced

Advanced opens automatically for overrides, Restore fallbacks, environment references and additional characteristics that the visual editor can represent.

- Required rows appear first. Reset (↺) clears a required row’s configuration and leaves it visible. Remove (×) deletes an optional or additional row.
- Search for individual characteristics or choose **Populate → Optional** to enable all optional ones. **Other** lists characteristics outside the selected service’s definition. Check the compatibility warning before adding one. Registered custom characteristics appear under **Custom**. Changing the service keeps explicit entries.
- Choose **Restore** and **+ Fallback** to specify a value for use when no valid saved value exists. **Unset** removes a value. False, zero and an empty string are explicit values.
- Expand a row and click **Inherited** to override a HAP property. **Reset** next to a property restores inheritance for that property alone.

### Manual JSON

Manual opens automatically when Basic and Advanced cannot safely represent the configuration. Select a diagnostic’s location to jump to the problem. Fixing the issues re-enables the visual tabs. Invalid JSON fails validation. Valid JSON with unsupported expressions, duplicate keys or unsafe numbers can still be saved in Manual.

Existing property overrides require no changes. The reserved `_nrchkb` object controls startup. Only the remaining properties go to HAP. The following lamp restores its power state with an Off fallback and starts at 75% brightness.

```json
{
    "On": { "_nrchkb": { "startup": "restore", "defaultValue": false } },
    "Brightness": {
        "minStep": 1,
        "_nrchkb": { "startup": "default", "defaultValue": 75 }
    }
}
```

In Advanced, choose the environment type for a single variable reference. The runtime substitutes expressions before parsing JSON. Supply JSON-compatible values. For example, set `MIN_TEMP` to `-20` and `STARTUP` to `wait` for this template.

```text
{
  "CurrentTemperature": {
    "minValue": ${MIN_TEMP},
    "_nrchkb": { "startup": "${STARTUP}" }
  }
}
```

Use Manual for complex expressions, unresolved custom definitions and base64 data or TLV8 values. Manual preserves the original number text, but JavaScript cannot safely represent every `uint64`. Startup validation rejects unsafe integers. Invalid metadata logs a warning. A missing or unreadable state file allows startup to continue.

## Persistence and limitations

Restore remembers values accepted by HAP from HomeKit, Node-RED and internal updates. A remembered value may be stale or may represent a command the device never executed. Consider this before restoring locks, motion, occupancy or other device reports. Avoid saving secrets. The state file contains plain JSON.

HAP transient characteristics do not retain values. ProgrammableSwitchEvent and ButtonEvent cannot use startup policies because replay could trigger automations. Custom event semantics cannot be detected automatically.

The Node-RED parent owns `nrchkb-characteristics-v1.json` in the user directory. Keep that directory on persistent storage. The store is separate from HomeKit pairing files. It identifies values by service node, host, accessory, service type, subtype and characteristic UUID. Child recovery can use changes already received by the parent before the disk write.

Dirty values are batched for five seconds and flushed on orderly close. Sudden process or power loss may lose that interval plus pending I/O. Failed writes are retried. Disabling Restore, removing a characteristic, changing service identity or deleting a service discards its saved state. Back up the user directory before making changes you might want to undo.
