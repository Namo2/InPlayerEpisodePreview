export const isTvLayout = (): boolean => document.documentElement.classList.contains('layout-tv')

// jellyfin-web dispatches remote, gamepad and keyboard input as a cancelable 'command' event
const onCommand = (element: Element, accepts: (e: CustomEvent) => boolean, handler: () => void): void => {
    element.addEventListener('command', (e: CustomEvent): void => {
        if (!accepts(e)) return
        e.preventDefault()
        e.stopPropagation()
        handler()
    })
}

export const onBackCommand = (element: Element, handler: () => void): void =>
    onCommand(element, (e: CustomEvent): boolean => e.detail?.command === 'back', handler)
