import { request } from '../request'
import type { Actions, Config, Plugin, ServiceNode } from './types'

type Command = {
    action: string
    confirm: boolean
    offset?: number
    data?: Config
}
type Result = { message: string; rows?: Record<string, string> }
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
    const panel = $('<details/>', { class: 'nrchkb-section' }).appendTo(body)
    $('<summary/>').text(actions.title).appendTo(panel)
    const content = $('<div/>', { class: 'nrchkb-section-body' }).appendTo(
        panel
    )
    if (actions.description)
        $('<div/>', { class: 'nrchkb-plugin-empty' })
            .text(actions.description)
            .appendTo(content)
    const message = $('<div/>', {
        class: 'nrchkb-plugin-result',
        role: 'status',
    }).appendTo(content)
    const show = (result: Result) => {
        message.empty()
        if (!result.rows) {
            $('<span/>').text(result.message).appendTo(message)
            return
        }
        for (const [label, value] of Object.entries(result.rows)) {
            $('<strong/>').text(label).appendTo(message)
            $('<div/>').text(value).appendTo(message)
        }
    }
    const toolbar = $('<div/>', { class: 'nrchkb-plugin-actions' }).appendTo(
        content
    )
    const key = actions.itemsKey || 'items'
    const call = <T = Result>(command: Command) =>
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
        const control = $('<button/>', {
            type: 'button',
            class: 'red-ui-button red-ui-button-small',
        })
            .text(button.label)
            .appendTo(toolbar)
        if (button.destructive) control.addClass('nrchkb-destructive')
        const run = async (selected?: File) => {
            toolbar.find('button').prop('disabled', true)
            try {
                if (button.confirm && !window.confirm(button.confirm)) return
                const command = {
                    action: button.action,
                    confirm: Boolean(button.confirm),
                }
                if (button.file === 'download') return await download(command)
                if (!selected) {
                    show(await call(command))
                    return
                }
                const data = JSON.parse(await selected.text())
                const items = data[key]
                if (!Array.isArray(items) || !items.length)
                    throw Error('Invalid or empty file')
                for (let i = 0; i < items.length; i += 500) {
                    const result = await call({
                        ...command,
                        data: { ...data, [key]: items.slice(i, i + 500) },
                    })
                    show(result)
                }
            } catch (error) {
                const failure = error as {
                    responseJSON?: { error?: string }
                    message?: string
                } | null
                show({
                    message:
                        failure?.responseJSON?.error ||
                        failure?.message ||
                        'Plugin request failed',
                })
            } finally {
                toolbar.find('button').prop('disabled', false)
            }
        }
        if (button.file === 'upload') {
            const file = $<HTMLInputElement>('<input/>', {
                type: 'file',
                accept: '.json',
                hidden: true,
            }).on('change', function () {
                const selected = this.files?.[0]
                this.value = ''
                if (selected) void run(selected)
            })
            control.on('click', () => file[0].click())
        } else control.on('click', () => void run())
    })
}
