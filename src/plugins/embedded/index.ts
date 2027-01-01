import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { NRCHKBRegisteredPlugin } from '../registry'
import { getPlugin, registerPlugin } from '../registry'

import {
    HOMEBRIDGE_CAMERA_FFMPEG_PLUGIN_ID,
    registerHomebridgeCameraFfmpegPlugin,
} from './homebridge-camera-ffmpeg'

// A portable embedded plugin ships its own Node-RED entry and a plugin.js descriptor.
export const embeddedPlugins: NRCHKBRegisteredPlugin[] = readdirSync(
    __dirname,
    { withFileTypes: true }
)
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(__dirname, entry.name, 'plugin.js'))
    .filter((file) => existsSync(file))
    .map((file) => require(file))

export const registerEmbeddedPlugins = (): void => {
    for (const { metadata, factory } of embeddedPlugins)
        if (!getPlugin(metadata.id)) registerPlugin(metadata, factory)
    if (!getPlugin(HOMEBRIDGE_CAMERA_FFMPEG_PLUGIN_ID)) {
        registerHomebridgeCameraFfmpegPlugin()
    }
}

export {
    createAutomaticHomebridgeCameraFfmpegPluginEntry,
    HOMEBRIDGE_CAMERA_FFMPEG_PLUGIN_ID,
    HOMEBRIDGE_CAMERA_FFMPEG_PLUGIN_NAME,
    mapLegacyCameraConfigToPluginConfig,
} from './homebridge-camera-ffmpeg'
