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

    if (isWatch) {
        await Promise.all([nodeCtx.watch(), editorCtx.watch()])
        console.log(
            `⚡ esbuild is watching ${entryPoints.length} files + editor...`
        )
    } else {
        await Promise.all([nodeCtx.rebuild(), editorCtx.rebuild()])
        await Promise.all([nodeCtx.dispose(), editorCtx.dispose()])
        console.log('📦 Production build complete.')
    }
}

run().catch((err) => {
    console.error(err)
    process.exit(1)
})
