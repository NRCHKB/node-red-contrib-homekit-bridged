import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: [
            'src/editor/**/*.test.ts',
            'src/test/nodes/characteristic-editor.test.ts',
            'src/test/nodes/pin-code-editor.test.ts',
        ],
        coverage: {
            provider: 'v8',
            include: ['src/editor/**/*.ts'],
            exclude: ['**/*.test.ts', '**/*.d.ts'],
            reportsDirectory: 'coverage/editor',
            reporter: ['text-summary', 'json-summary', 'lcov', 'html'],
        },
    },
})
