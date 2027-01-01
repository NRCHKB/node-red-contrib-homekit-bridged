module.exports = (RED) =>
    RED.nodes.registerType(
        'fixture-server',
        function (config) {
            RED.nodes.createNode(this, config)
        },
        {
            credentials: {
                username: { type: 'text' },
                password: { type: 'password' },
            },
        }
    )
