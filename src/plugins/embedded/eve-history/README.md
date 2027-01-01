# Eve History (experimental)

[Issue #168](https://github.com/NRCHKB/node-red-contrib-homekit-bridged/issues/168) requests history in Eve. This embedded Service 2 plugin implements the [Eve logging protocol](https://github.com/simont77/fakegato-history/wiki/Elgato-Eve-History-Protocol) in TypeScript. The [Fakegato reference implementation](https://github.com/simont77/fakegato-history/blob/master/fakegato-history.js) documents additional profile layouts. No Homebridge history package is required.

All profiles are experimental. A passing binary test does not establish that Eve displays a chart for the accessory. The app can also require matching live characteristics. Apple Home history is outside this feature.

## Setup

1. Open a Service 2 node. Under **Plugins → Add plugin** choose **Eve History**. Attach it once per accessory, preferably on the parent. Select the profile explicitly.
2. Keep the mapping as `{}` for automatic matching across the accessory. If a UUID appears more than once, the plugin warns and skips that field. Use the service display name or subtype and, optionally, the characteristic display name or full UUID to select a source.
3. Deploy and send normal characteristic updates. Reopen the plugin and expand **Statistics and management**. Refresh shows the deployed profile, count, primary file size and time range. Import, export and reset affect the running instance immediately, even if you cancel the edit dialog. Management uses the Node-RED admin permission `nrchkb.write`.

For example, to select a specific temperature service and a custom pressure characteristic, enter this mapping in the weather profile.

```json
{
    "temp": { "service": "Garden" },
    "pressure": { "characteristic": "Air Pressure" }
}
```

## Profiles and numeric inputs

| Profile | Fields                                            | Default sources                                                 |
| ------- | ------------------------------------------------- | --------------------------------------------------------------- |
| weather | Any of temp (°C), humidity (%), pressure (hPa)    | CurrentTemperature, CurrentRelativeHumidity, E863F10F           |
| energy  | power (W)                                         | Eve-Watt (E863F10D)                                             |
| room    | temp, humidity, ppm                               | CurrentTemperature, CurrentRelativeHumidity, CarbonDioxideLevel |
| room2   | temp, humidity, voc                               | CurrentTemperature, CurrentRelativeHumidity, VOCDensity         |
| door    | status (0 closed, 1 open)                         | ContactSensorState                                              |
| motion  | status (0 clear, 1 detected)                      | MotionDetected                                                  |
| switch  | status (0 off, 1 on)                              | On                                                              |
| thermo  | currentTemp, setTemp (°C), valvePosition (%)      | CurrentTemperature, TargetTemperature, manual valve mapping     |
| aqua    | status (1 active, 0 stopped), waterAmount on stop | Active, manual water counter mapping                            |

For custom fields, supply values in the profile's wire units. Aqua uses a per-session unsigned counter on stop. Map it before the stop transition or send a complete explicit record. Check VOC and water scaling on your device. The plugin does not create missing sensor characteristics or infer valve position. Incomplete required samples are skipped.

### Sampling

Periodic profiles default to 600 seconds. The interval accepts 1–86,400 seconds. Energy always integrates power over 600 seconds and skips incomplete windows. Explicit energy records represent average watts over the full interval. Switch, motion, door and aqua record state transitions. Thermo also records changes. Collection starts with incoming values. Polling a characteristic from HomeKit does not refresh its timestamp.

- **timeout** reuses readings for up to 1,800 seconds by default. Change the timeout in seconds. Missing measurements leave gaps.
- **fresh** additionally requires a report within each periodic window.
- **hold** keeps the last reported value until replaced. Stale power can inflate consumption.

## Node-RED commands

Send a command to the Service 2 node that owns Eve History. For example, this Function node updates a switch and queries its history after the update. Omit the payload for a query alone. Topic filtering still applies.

```js
msg.payload = { On: true }
msg.nrchkb = {
    plugins: {
        'nrchkb-eve-history:eve-history': {
            command: { query: { from: 0, offset: 0, limit: 100 } },
        },
    },
}
return msg
```

Read `msg.nrchkb.results['nrchkb-eve-history:eve-history']` on the **Plugin results** output. Check `success` before using `data.records`. Failures include `error` and go to Node-RED's error handler. The reply retains the original payload, so avoid routing it back to this service.

Set `order` alongside `command` to run before (negative) or after (positive, default 100) characteristic updates. Optional `timeout` accepts 100–60000 ms (default 10000). Set `onError` to `'continue'` to run later steps after a failure. The default is `'stop'`.

Use one of these objects as the `command` value, matching the selected profile.

```js
{ append: { temp: 21.3 } }
{ import: [{ time: Math.floor(Date.now() / 1000) - 600, temp: 20.8 }] }
{ query: { from: 0, offset: 0, limit: 100 } }
{ export: { offset: 0, limit: 500 } }
{ stats: true }
{ delete: { from: 1700000000, to: 1700000600, confirm: true } }
{ reset: { confirm: true } }
```

Use whole Unix seconds. Append defaults to now. Imports require time on every record. The newest submission for the same second replaces the complete record, including multiple transitions within a second. Identical records are deduplicated. Future and expired rows are rejected. Query and export return `profile`, `first` (Eve reference address), `total` and ascending `records`. Time bounds are inclusive. Page size defaults to 500 and is capped at 1,000. For isolated hosts, send small batches to stay within the host IPC limits. Editor imports commit in batches of 500, so earlier batches can remain if a later batch fails.

## Storage and synchronization

Each accessory UUID and profile has a separate JSON file under `<userDir>/nrchkb/history/`. Defaults are 30 days and 10,000 records. The oldest readings expire at either limit. Maximum capacity is 65,534 readings plus the Eve reference entry. Files contain plaintext household activity. Protect the Node-RED user directory and backups.

Dirty state is written about every ten seconds and on orderly close. A crash can lose the latest batch. Writes replace the primary file atomically and refresh a backup. A corrupt primary is recovered from a valid backup. Reset clears the deployed profile only. Removing the plugin or changing profiles leaves prior files in place. Retention runs while the profile is active.

Each Eve connection reads a snapshot in batches. Rewriting, deleting or backfilling history invalidates active transfers and allocates new addresses. The host clock is authoritative. Previously synchronized data can remain in the phone's cache.

## Verification before promoting a profile

Check the live tile and graph in Eve.app on a paired test accessory. Compare timestamps, units, changes, missing intervals and totals against a flow export. Reopen the app for incremental retrieval, restart Node-RED, redeploy a linked service, roll past the configured limit, then test backfill and reset. Record app version, host mode, accessory configuration and observed results before removing the experimental label.

## Standalone package

The plugin ID is `nrchkb-eve-history:eve-history` in both modes. The first local prototype used `node-red-contrib-homekit-bridged:eve-history`. If you saved a flow with that prototype, update the plugin ID before redeploying. Storage paths are unchanged.

To extract, move this entire directory outside the host source tree and run a clean host build with `npm run build`. In the moved directory run `npm install`, `npm test` and `npm pack`. The prepack script compiles the Node-RED registration module. Install the resulting tarball into the Node-RED user directory alongside the rebuilt host and restart Node-RED. Use one copy of the plugin. The host must provide the Service 2 plugin runtime hooks. The package shares HAP-NodeJS through a peer dependency.
