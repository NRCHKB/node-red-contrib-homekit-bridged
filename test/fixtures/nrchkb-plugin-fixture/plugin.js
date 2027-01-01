const { name: packageName } = require('./package.json')
const pluginId = packageName + ':fixture'
const metadata = {
    id: pluginId,
    packageName,
    pluginName: 'fixture',
    displayName: 'Fixture',
    author: 'Test',
    version: '1.0.0',
    description: 'Worker isolation test',
    editor: {
        sections: [
            {
                fields: [
                    {
                        path: 'controller',
                        label: 'Server',
                        type: 'config-node',
                        configNodeType: 'fixture-server',
                        configNodeModule: 'server',
                    },
                ],
            },
        ],
    },
    capabilities: {},
    attachment: 'config-node',
}

const { Service, Characteristic } = require('@homebridge/hap-nodejs')
let registrations = 0
module.exports = (RED) => {
    if (++registrations > 1) throw new Error('Plugin registered twice')
    RED.plugins.registerPlugin(pluginId, {
        type: 'nrchkb-homekit-plugin',
        metadata: metadata,
        factory: {
            attach(context) {
                const controller = context.RED.nodes.getNode(
                    context.config.controller
                )
                if (
                    controller.credentials.username !== 'fixture-user' ||
                    controller.credentials.password !== 'fixture-password'
                )
                    throw new Error('Fixture credentials missing')
                const name = 'Fixture for ' + context.serviceInformation.name
                const subtype = context.serviceInformation.UUID + ':fixture'
                const service =
                    context.accessory.getServiceById(Service.Switch, subtype) ??
                    context.accessory.addService(Service.Switch, name, subtype)
                service.setCharacteristic(Characteristic.Name, name)
                service.getCharacteristic(Characteristic.On).value =
                    process.pid !== context.config.parentPid
                return service
            },
        },
    })
}
