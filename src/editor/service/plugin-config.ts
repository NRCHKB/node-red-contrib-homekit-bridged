import { getPathParts } from './plugin-fields'
import {
    type Config,
    type Entry,
    isConfig,
    type Plugin,
    pluginData,
    type ServiceNode,
} from './types'

export { normalizePlugins } from '../../shared/PluginEntries'

const cloneObject = function (value: Config | undefined): Config {
    return $.extend(true, {}, value || {})
}

const setConfigValue = function (config: Config, path: string, value: unknown) {
    const parts = getPathParts(path)
    let current = config

    for (const [index, part] of parts.entries()) {
        if (index === parts.length - 1) {
            current[part] = value
            return
        }
        const next = current[part]
        if (isConfig(next)) current = next
        else current = current[part] = {}
    }
}

const getPluginDefaultConfig = function (plugin?: Plugin) {
    return cloneObject(plugin && plugin.editor && plugin.editor.defaultConfig)
}

const mergePluginConfig = function (
    plugin: Plugin | undefined,
    config: Config
): Config {
    return $.extend(true, getPluginDefaultConfig(plugin), config || {})
}

const readPluginConfig = function (
    section: JQuery,
    entry: Entry,
    plugin?: Plugin
) {
    if (entry.config !== undefined && !isConfig(entry.config))
        return entry.config
    const config = mergePluginConfig(plugin, entry.config ?? {})

    section.find('[data-plugin-config-path]').each(function () {
        const input = $(this)
        const path = input.attr('data-plugin-config-path')
        const field = pluginData(input, 'pluginField')

        if (!path) {
            return
        }

        if (field?.type === 'checkbox') {
            setConfigValue(config, path, input.is(':checked'))
        } else if (field?.type === 'number') {
            const value = input.val()
            setConfigValue(
                config,
                path,
                value === '' || value === undefined ? undefined : Number(value)
            )
        } else if (field?.type === 'dynamic-select') {
            const value =
                input.val() || pluginData(input, 'pluginDynamicValue') || ''
            setConfigValue(config, path, value)
        } else {
            setConfigValue(config, path, input.val())
        }
    })

    return config
}

function buildCameraPluginEntry(
    node: ServiceNode,
    cameraPluginId: string,
    plugin: Plugin | undefined,
    existing: Entry | undefined
) {
    const defaultConfig = getPluginDefaultConfig(plugin)

    // If we don't have an existing entry, merge service node's camera config into default config
    if (
        !existing &&
        defaultConfig &&
        isConfig(defaultConfig.camera) &&
        isConfig(defaultConfig.camera.videoConfig)
    ) {
        if (node.cameraConfigVideoProcessor) {
            defaultConfig.videoProcessor = node.cameraConfigVideoProcessor
        }
        if (node.cameraConfigSource) {
            defaultConfig.camera.videoConfig.source = node.cameraConfigSource
        }
        if (node.cameraConfigStillImageSource) {
            defaultConfig.camera.videoConfig.stillImageSource =
                node.cameraConfigStillImageSource
        }
        if (node.cameraConfigMaxStreams !== undefined) {
            defaultConfig.camera.videoConfig.maxStreams =
                node.cameraConfigMaxStreams
        }
        if (node.cameraConfigMaxWidth !== undefined) {
            defaultConfig.camera.videoConfig.maxWidth =
                node.cameraConfigMaxWidth
        }
        if (node.cameraConfigMaxHeight !== undefined) {
            defaultConfig.camera.videoConfig.maxHeight =
                node.cameraConfigMaxHeight
        }
        if (node.cameraConfigMaxFPS !== undefined) {
            defaultConfig.camera.videoConfig.maxFPS = node.cameraConfigMaxFPS
        }
        if (node.cameraConfigMaxBitrate !== undefined) {
            defaultConfig.camera.videoConfig.maxBitrate =
                node.cameraConfigMaxBitrate
        }
        if (node.cameraConfigVideoCodec) {
            defaultConfig.camera.videoConfig.vcodec =
                node.cameraConfigVideoCodec
        }
        if (node.cameraConfigAudio !== undefined) {
            defaultConfig.camera.videoConfig.audio = node.cameraConfigAudio
        }
        if (node.cameraConfigPacketSize !== undefined) {
            defaultConfig.camera.videoConfig.packetSize =
                node.cameraConfigPacketSize
        }
        if (node.cameraConfigMapVideo) {
            defaultConfig.camera.videoConfig.mapvideo =
                node.cameraConfigMapVideo
        }
        if (node.cameraConfigMapAudio) {
            defaultConfig.camera.videoConfig.mapaudio =
                node.cameraConfigMapAudio
        }
        if (node.cameraConfigVideoFilter) {
            defaultConfig.camera.videoConfig.videoFilter =
                node.cameraConfigVideoFilter
        }
        if (node.cameraConfigAdditionalCommandLine) {
            defaultConfig.camera.videoConfig.encoderOptions =
                node.cameraConfigAdditionalCommandLine
        }
        if (node.cameraConfigDebug !== undefined) {
            defaultConfig.camera.videoConfig.debug = node.cameraConfigDebug
        }
    }

    return {
        id: cameraPluginId,
        automatic: existing ? existing.automatic !== false : true,
        modified: existing ? existing.modified === true : false,
        config: existing ? existing.config : defaultConfig,
    }
}

export {
    buildCameraPluginEntry,
    getPluginDefaultConfig,
    mergePluginConfig,
    readPluginConfig,
}
