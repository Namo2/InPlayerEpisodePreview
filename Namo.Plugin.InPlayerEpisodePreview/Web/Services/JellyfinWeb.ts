export const isTvLayout = (): boolean => document.documentElement.classList.contains('layout-tv')

// emby-button adds show-focus in the TV layout, not to a button that has the emby-button class already.
// Templates set that class themselves: the dashboard doesn't register emby-ratingbutton.
export const showFocusClass = (): string => isTvLayout() ? ' show-focus' : ''

// Enter and the arrow keys. Not matched by key, which is e.g. 'GamepadA' for jellyfin-web's gamepad events
const FOCUSED_ELEMENT_KEY_CODES: Set<number> = new Set([13, 37, 38, 39, 40])
export const actsOnFocusedElement = (event: KeyboardEvent): boolean => FOCUSED_ELEMENT_KEY_CODES.has(event.keyCode)

export const isTopDialog = (dialog: Element): boolean => {
    const dialogs = document.querySelectorAll('.dialogContainer .dialog.opened')
    return dialogs[dialogs.length - 1] === dialog
}

export const hasUsableFocusWithin = (container: Element): boolean => {
    const focused = document.activeElement as HTMLButtonElement | null
    return container.contains(focused) && !focused.disabled && focused.offsetParent !== null
}

// The video OSD reruns its auto-hide check on pointerup, and skips hiding while a dialog is open
export const resetOsdIdle = (): void => {
    window.dispatchEvent(new Event(window.PointerEvent ? 'pointerup' : 'mouseup'))
}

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

const FOCUSED_ELEMENT_COMMANDS: Set<string> = new Set(['up', 'down', 'left', 'right', 'select'])
export const onUnfocusedCommand = (dialog: Element, handler: () => void): void =>
    onCommand(dialog, (e: CustomEvent): boolean => FOCUSED_ELEMENT_COMMANDS.has(e.detail?.command) && !hasUsableFocusWithin(dialog), handler)
