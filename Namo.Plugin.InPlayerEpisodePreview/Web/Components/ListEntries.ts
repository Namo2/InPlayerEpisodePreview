// Key of a list entry: item id and position in its group. An item can be listed twice, e.g. in a play queue.
export const entryKey = (itemId: string, position: number): string => `${itemId}-${position}`

// Rendered list entries of an item
export const getItemEntries = (itemId: string): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>(`.previewItemEntry[data-id="${itemId}"]`))

export const getAllEntries = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>('.previewItemEntry'))
