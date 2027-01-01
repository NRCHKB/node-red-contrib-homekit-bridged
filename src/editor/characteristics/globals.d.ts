interface TypedInputConfigOption {
    value: string
    label: string
    hasValue?: boolean
}

interface TypedInputTypeDefinition {
    value: string
    label?: string
    icon?: string
    hasValue?: boolean
    options?: Array<string | TypedInputConfigOption>
    multiple?: boolean
}

interface JQueryRequest<T> {
    done(callback: (data: T) => void): this
    fail(callback: () => void): this
}

interface JQueryObject {
    length: number
    [index: number]: HTMLElement
    addClass(className: string): this
    append(content: string | JQueryObject): this
    appendTo(target: JQueryObject): this
    attr(name: string): string | undefined
    attr(name: string, value: string | number): this
    attr(attributes: Record<string, string | number>): this
    children(selector?: string): JQueryObject
    closest(selector: string): JQueryObject
    css(property: string): string
    empty(): this
    filter(
        predicate: string | ((this: HTMLElement, index: number) => boolean)
    ): JQueryObject
    find(selector: string): JQueryObject
    first(): JQueryObject
    hide(): this
    insertAfter(target: JQueryObject): this
    insertBefore(target: JQueryObject): this
    is(selector: string): boolean
    last(): JQueryObject
    on(events: string, handler: () => void): this
    parent(): JQueryObject
    prop(name: string): boolean
    prop(name: string, value: boolean): this
    prop(properties: Record<string, boolean>): this
    removeAttr(name: string): this
    removeClass(className: string): this
    text(): string
    text(value: string): this
    toggle(show?: boolean): this
    toggleClass(className: string, state?: boolean): this
    trigger(event: string): this
    typedInput(config: {
        types: Array<string | TypedInputTypeDefinition>
        default: string
    }): this
    typedInput(method: 'width', value: string): this
    typedInput(method: 'type' | 'value'): string
    val(): string
    val(value: string | number): this
}

interface JQueryStatic {
    (selectorOrHtml: string | Element): JQueryObject
    getJSON<T>(url: string, data?: Record<string, unknown>): JQueryRequest<T>
}

interface RedEditorApi {
    editor: {
        editJSON(options: {
            value: string
            focus: boolean
            complete: (value: string) => void
        }): void
    }
}

declare const $: JQueryStatic
declare const RED: RedEditorApi

interface Window {
    nrchkbValues?: unknown
}
