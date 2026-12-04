export enum ListView {
    // All entries open, title and description next to the image
    Normal = 0,
    // All entries open, title above the image
    Stacked = 1,
    // Entries collapsed, a click opens one
    Minimal = 2,
}

export const showsAllEntriesOpen = (view: ListView): boolean => view !== ListView.Minimal
