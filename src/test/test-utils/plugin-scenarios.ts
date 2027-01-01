import { readFileSync } from 'node:fs'
import { globSync } from 'glob'

// Optional switch scenarios travel with the embedded package.
export const pluginScenarios = globSync(
    'src/plugins/embedded/*/switch-test.json'
).map((file) => JSON.parse(readFileSync(file, 'utf8')))
