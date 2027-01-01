// jQuery's ajax overloads do not carry the response type through to callbacks.
export function request<T>(settings: JQuery.AjaxSettings): JQuery.jqXHR<T> {
    return $.ajax(settings)
}
