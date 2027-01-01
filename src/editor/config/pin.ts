const forbiddenPinCodes = [
    '00000000',
    '11111111',
    '22222222',
    '33333333',
    '44444444',
    '55555555',
    '66666666',
    '77777777',
    '88888888',
    '99999999',
    '12345678',
    '87654321',
]

export function generatePinCode(): string {
    let code: string
    do {
        const digits = crypto.getRandomValues(new Uint8Array(16))
        // Discard the incomplete final group of ten to keep every digit equally likely.
        code = Array.from(digits)
            .filter((byte) => byte < 250)
            .slice(0, 8)
            .map((byte) => byte % 10)
            .join('')
    } while (code.length !== 8 || forbiddenPinCodes.includes(code))
    return code.slice(0, 4) + '-' + code.slice(4)
}
export function validatePinCode(
    this: { pinCode?: unknown; _config?: { pinCode?: string } } | void,
    value: unknown
) {
    if (typeof value !== 'string' || !value || value.trim() !== value) {
        return false
    }

    if (
        !/^(?:[0-9]{8}|[0-9]{3}-[0-9]{2}-[0-9]{3}|[0-9]{4}-[0-9]{4})$/.test(
            value
        )
    ) {
        return false
    }

    if (!forbiddenPinCodes.includes(value.replaceAll('-', ''))) {
        return true
    }

    // Node-RED 5 stores each imported property as JSON in _config.
    // Preserve an existing pairing code only while it remains unchanged.
    return (
        this?.pinCode === value &&
        this._config?.pinCode === JSON.stringify(value)
    )
}
