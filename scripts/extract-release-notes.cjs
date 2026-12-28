const fs = require('node:fs')
const path = require('node:path')

const version = process.argv[2]
if (!version) {
    console.error('Usage: node scripts/extract-release-notes.cjs <version>')
    process.exit(1)
}

const changelogPath = path.resolve(__dirname, '..', 'CHANGELOG.md')
const lines = fs.readFileSync(changelogPath, 'utf8').split(/\r?\n/)
const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const headerPattern = new RegExp(`^## \\[${escapedVersion}\\]`)
const start = lines.findIndex((line) => headerPattern.test(line))
if (start === -1) {
    console.error(`Version ${version} not found in CHANGELOG.md`)
    process.exit(1)
}

let end = lines.findIndex((line, index) => index > start && /^## \[/.test(line))
if (end === -1) {
    end = lines.length
}

const notes = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
if (!notes) {
    console.error(`No release notes found for version ${version}`)
    process.exit(1)
}

process.stdout.write(`${notes}\n`)
