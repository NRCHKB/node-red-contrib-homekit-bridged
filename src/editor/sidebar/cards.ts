export function pairingCards(
    getList: () => JQuery,
    slideUpElement: (card: JQuery, duration: number, done: () => void) => void
) {
    const findSidebarCard = function (hostId: string) {
        return getList()
            .children('.nrchkb-sidebar-pairing-card')
            .filter(function () {
                const card = $(this)
                // A pending slideUp callback will remove this element even if the host republishes.
                return (
                    card.attr('data-host-id') === hostId &&
                    !card.data('nrchkbRemoving')
                )
            })
    }

    const removeSidebarCard = function (card: JQuery, onComplete?: () => void) {
        if (card.data('nrchkbRemoving')) {
            return
        }

        card.data('nrchkbRemoving', true)
        slideUpElement(card, 180, function () {
            card.remove()
            if (onComplete) {
                onComplete()
            }
        })
    }

    return { findSidebarCard, removeSidebarCard }
}
