import { readFileSync } from 'node:fs'

// Node-RED loads ordered resources before evaluating inline registration scripts.
export function editorScripts(html: string) {
    const resources = Array.from(
        html.matchAll(
            /<script data-sync="true" src="resources\/node-red-contrib-homekit-bridged\/([\w-]+\.js)"><\/script>/g
        ),
        (match) => readFileSync('resources/' + match[1], 'utf8')
    )
    const scripts = Array.from(
        html.matchAll(/<script type="text\/javascript">([\s\S]*?)<\/script>/g),
        (match) => match[1]
    )
    return [...resources, ...scripts]
}
