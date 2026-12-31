import { request } from '../request'
import type { Actions, Config, Plugin, ServiceNode } from './types'

type Command = {
    action: string
    confirm: boolean
    offset?: number
    data?: Config
}
type Page = {
    items: unknown[]
    total: number
    revision: number
    filename: string
    attributes: Config
}
export function renderPluginActions(
    node: ServiceNode,
    body: JQuery,
    plugin: Plugin,
    actions: Actions
) {
    const panel = $('<details/>').appendTo(body)
    $('<summary/>').text(actions.title).appendTo(panel)
    const message = $('<p/>').appendTo(panel)
    const key = actions.itemsKey || 'items'
    const call = <T = { message: string }>(command: Command) =>
        request<T>({
            url:
                'nrchkb/plugins/' +
                encodeURIComponent(node.id) +
                '/' +
                encodeURIComponent(plugin.id) +
                '/command',
            method: 'POST',
            contentType: 'application/json',
            data: JSON.stringify(command),
        })
    const download = async (command: Command) => {
        const page = await call<Page>(command)
        const items = page.items
        while (items.length < page.total) {
            const next = await call<Page>({ ...command, offset: items.length })
            if (
                !next.items.length ||
                next.revision !== page.revision ||
                next.total !== page.total ||
                next.filename !== page.filename
            )
                throw Error('Data changed during export. Retry.')
            items.push(...next.items)
        }
        const json = JSON.stringify({ ...page.attributes, [key]: items })
        const link = document.createElement('a')
        link.href = URL.createObjectURL(
            new Blob([json], { type: 'application/json' })
        )
        link.download = page.filename
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }
    actions.buttons.forEach((button) => {
        const file =
            button.file === 'upload' &&
            $<HTMLInputElement>('<input/>', {
                type: 'file',
                accept: '.json',
            }).appendTo(panel)
        $('<button/>', { type: 'button', class: 'red-ui-button' })
            .text(button.label)
            .appendTo(panel)
            .on('click', async function () {
                $(this).prop('disabled', true)
                try {
                    if (button.confirm && !window.confirm(button.confirm))
                        return
                    const command = {
                        action: button.action,
                        confirm: Boolean(button.confirm),
                    }
                    if (button.file === 'download')
                        return await download(command)
                    if (!file) {
                        message.text((await call(command)).message)
                        return
                    }
                    const selected = file[0].files?.[0]
                    if (!selected) throw Error('Choose a JSON file first.')
                    const data = JSON.parse(await selected.text())
                    const items = data[key]
                    if (!Array.isArray(items) || !items.length)
                        throw Error('Invalid or empty file')
                    for (let i = 0; i < items.length; i += 500) {
                        const result = await call({
                            ...command,
                            data: { ...data, [key]: items.slice(i, i + 500) },
                        })
                        message.text(result.message)
                    }
                } catch (error) {
                    const failure = error as {
                        responseJSON?: { error?: string }
                        message?: string
                    } | null
                    message.text(
                        failure?.responseJSON?.error ||
                            failure?.message ||
                            'Plugin request failed'
                    )
                } finally {
                    $(this).prop('disabled', false)
                }
            })
    })
}
