const esbuild = require('esbuild')
const { globSync } = require('glob')
const path = require('node:path')

const isWatch = process.argv.includes('--watch')

const entryPoints = globSync('src/**/*.ts', {
    ignore: [
        'src/test/**',
        'src/test**',
        'src/editor/**',
        'src/plugins/embedded/**/*.test.ts',
        'src/plugins/embedded/*/dist/**',
    ],
}).map((entryPoint) => path.resolve(entryPoint))

async function run() {
    if (entryPoints.length === 0) {
        console.error('❌ No entry point files found to compile!')
        process.exit(1)
    }

    const nodeCtx = await esbuild.context({
        outbase: path.resolve('src'),
        entryPoints: entryPoints,
        format: 'cjs',
        outdir: 'build',
        platform: 'node',
    })
    const editorCtx = await esbuild.context({
        entryPoints: [path.resolve('src/editor/characteristics/index.ts')],
        bundle: true,
        format: 'iife',
        globalName: 'nrchkbValues',
        outfile: path.resolve('resources/characteristics.js'),
        platform: 'browser',
        target: 'es2022',
        footer: {
            js: 'if (typeof module !== "undefined" && module.exports) module.exports = nrchkbValues; else window.nrchkbValues = nrchkbValues;',
        },
    })

    const contexts = [nodeCtx, editorCtx]
    for (const [entry, name, globalName] of [
        ['config', 'config-editor', 'nrchkbConfigEditor'],
        ['sidebar', 'sidebar', 'nrchkbSidebar'],
        ['service', 'service-editor', 'nrchkbServiceEditor'],
    ]) {
        contexts.push(
            await esbuild.context({
                entryPoints: [path.resolve(`src/editor/${entry}/index.ts`)],
                bundle: true,
                format: 'iife',
                globalName,
                outfile: path.resolve(`resources/${name}.js`),
                platform: 'browser',
                target: 'es2022',
            })
        )
    }
    if (isWatch) {
        await Promise.all(contexts.map((ctx) => ctx.watch()))
        console.log(
            `⚡ esbuild is watching ${entryPoints.length} files + editor...`
        )
    } else {
        await Promise.all(contexts.map((ctx) => ctx.rebuild()))
        await Promise.all(contexts.map((ctx) => ctx.dispose()))
        console.log('📦 Production build complete.')
    }
}

run().catch((err) => {
    console.error(err)
    process.exit(1)
})
