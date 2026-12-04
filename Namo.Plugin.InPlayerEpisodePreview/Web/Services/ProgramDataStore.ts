import {ProgramData} from "../Models/ProgramData";
import {Group, UNKNOWN_WATCHED_COUNT} from "../Models/PreviewData/Group";
import {PreviewItem} from "../Models/PreviewData/PreviewItem";
import {ItemType} from "../Models/ItemType";
import {DefaultPluginSettings, PluginSettings} from "../Models/PluginSettings";
import {DefaultServerSettings, ServerSettings} from "../Models/ServerSettings";
import {ListView} from "../Models/ListView";

const GROUPS_CACHE_TTL = 5 * 60 * 1000

// Item Type mappings for the Types selectable in the Plugin Configuration
const PREVIEW_TYPE_GROUPS: Partial<Record<ItemType, ItemType[]>> = {
    [ItemType.Series]: [ItemType.Series, ItemType.Season, ItemType.Episode],
    [ItemType.BoxSet]: [ItemType.BoxSet, ItemType.Playlist],
    [ItemType.Video]: [ItemType.Video, ItemType.Folder]
}

export class ProgramDataStore {
    private _programData: ProgramData
    private _viewToken: number = 0
    private _groupsCachedAt: number | null = null
    private _groupsUserId: string | null = null
    
    public playingItemStopped: boolean = false
    // Item restarts on another version. Its stop report doesn't change its position.
    public restartingItemId: string | null = null
    // Position of the playing entry in its group. An item can be listed twice.
    // standIn: listed item that counts as playing for an unlisted one, e.g. the stacked video while its part plays
    private _playingEntry: { groupId: string, position: number, standIn?: { itemId: string, forItemId: string } } | null = null
    // Set on each popup open, fixed while it's open. A rotation can cross the phone size, entries of two views don't mix.
    private _listView: ListView | null = null

    constructor() {
        this._programData = {
            activeMediaSourceId: '',
            activeGroupId: '',
            boxSetName: '',
            type: undefined,
            groups: [],
            pluginSettings: DefaultPluginSettings,
            serverSettings: DefaultServerSettings
        }
    }

    public get activeMediaSourceId(): string {
        return this._programData.activeMediaSourceId
    }

    public set activeMediaSourceId(activeMediaSourceId: string) {
        this._programData.activeMediaSourceId = activeMediaSourceId
    }

    public get activeGroupId(): string {
        return this._programData.activeGroupId
    }

    public set activeGroupId(activeGroupId: string) {
        this._programData.activeGroupId = activeGroupId
    }

    public get activeGroup(): Group {
        return this.groups.find(group => group.groupId === this.activeGroupId)
    }

    public get type(): ItemType {
        return this._programData.type
    }

    public set type(type: ItemType) {
        this._programData.type = type
    }

    public get boxSetName(): string {
        return this._programData.boxSetName
    }

    public set boxSetName(boxSetName: string) {
        this._programData.boxSetName = boxSetName
    }

    public get groups(): Group[] {
        return this._programData.groups
    }

    public set groups(groups: Group[]) {
        this._programData.groups = groups
    }

    public get pluginSettings(): PluginSettings {
        return this._programData.pluginSettings
    }

    public set pluginSettings(settings: PluginSettings) {
        this._programData.pluginSettings = settings
    }

    public get listView(): ListView {
        return this._listView ?? this.pluginSettings.ListView
    }

    public set listView(view: ListView) {
        this._listView = view
    }

    public get serverSettings(): ServerSettings {
        return this._programData.serverSettings
    }

    public set serverSettings(settings: ServerSettings) {
        this._programData.serverSettings = settings
    }
    
    public markGroupsFetched(): void {
        this._groupsCachedAt = Date.now()
        this._groupsUserId = ApiClient.getCurrentUserId()
    }

    public invalidateGroupsCache(): void {
        this._groupsCachedAt = null
    }

    // Groups depend on the user (e.g. private playlists). A tab can switch users without a reload.
    public get isGroupsCacheExpired(): boolean {
        return this._groupsCachedAt === null || Date.now() - this._groupsCachedAt > GROUPS_CACHE_TTL
            || this._groupsUserId !== ApiClient.getCurrentUserId()
    }

    public isTypeAllowedForPreview(type: ItemType): boolean {
        return this.allowedPreviewTypes.some(configuredType => (PREVIEW_TYPE_GROUPS[configuredType] ?? [configuredType]).includes(type))
    }

    public get allowedPreviewTypes() {
        return this.pluginSettings.EnabledItemTypes
    }

    public getItemById(itemId: string): PreviewItem {
        return this.groups
            .flatMap(group => group.items)
            .find(item => item.Id === itemId)
    }
    
    public recordLoadedItems(groupId: string, items: PreviewItem[], startIndex: number, totalRecordCount: number): void {
        this._programData.groups = this._programData.groups.map(group => {
            if (group.groupId !== groupId)
                return group

            if (group.loadedStartIndex === undefined || group.loadedEndIndex === undefined) {
                return { ...group, items, loadedStartIndex: startIndex, loadedEndIndex: startIndex + items.length, loadedTotalRecordCount: totalRecordCount }
            }

            if (startIndex >= group.loadedEndIndex) {
                return { ...group, items: [...group.items, ...items], loadedEndIndex: startIndex + items.length, loadedTotalRecordCount: totalRecordCount }
            }

            if (startIndex < group.loadedStartIndex) {
                return { ...group, items: [...items, ...group.items], loadedStartIndex: startIndex, loadedTotalRecordCount: totalRecordCount }
            }

            return group
        })
    }
    
    public setGroupWatchedCount(groupId: string, playedItemCount: number, totalItemCount: number, playedRuntimeTicks: number, totalRuntimeTicks: number): void {
        this.groups = this.groups.map(g => g.groupId === groupId ? { ...g, playedItemCount, totalItemCount, playedRuntimeTicks, totalRuntimeTicks } : g)
    }

    // An item can be listed in several groups. A group without a loaded count gets the current one from the server.
    // Server counts every copy of an item in a group.
    public adjustGroupWatchStats(itemId: string, deltaPlayedCount: number, deltaPlayedRuntimeTicks: number): Group[] {
        const updatedGroups: Group[] = []
        this.groups = this.groups.map(group => {
            const copies = group.items.filter(item => item.Id === itemId).length
            if (group.playedItemCount === UNKNOWN_WATCHED_COUNT || !copies)
                return group

            const updatedGroup: Group = {
                ...group,
                playedItemCount: group.playedItemCount + deltaPlayedCount * copies,
                playedRuntimeTicks: group.playedRuntimeTicks === UNKNOWN_WATCHED_COUNT ? UNKNOWN_WATCHED_COUNT : group.playedRuntimeTicks + deltaPlayedRuntimeTicks * copies
            }
            updatedGroups.push(updatedGroup)
            return updatedGroup
        })
        return updatedGroups
    }

    // Item at an absolute position of a group, if that page is loaded
    private itemIdAt(groupId: string, position: number): string | undefined {
        const group = this.groups.find(g => g.groupId === groupId)
        if (group?.loadedStartIndex === undefined) return undefined
        return group.items[position - group.loadedStartIndex]?.Id
    }

    private firstPositionOf(groupId: string, itemId: string): number | undefined {
        const group = this.groups.find(g => g.groupId === groupId)
        const index = group?.items.findIndex(item => item.Id === itemId) ?? -1
        return index >= 0 ? (group.loadedStartIndex ?? 0) + index : undefined
    }

    public setPlayingEntry(groupId: string, position: number, standIn?: { itemId: string, forItemId: string }): void {
        this._playingEntry = { groupId, position, standIn }
    }

    // Next or previous entry plays the new item. Otherwise the position is unknown.
    public followPlayingItem(itemId: string): void {
        const entry = this._playingEntry
        if (!entry || entry.standIn?.forItemId === itemId || this.itemIdAt(entry.groupId, entry.position) === itemId) return

        const neighbour = [entry.position + 1, entry.position - 1].find(position => this.itemIdAt(entry.groupId, position) === itemId)
        this._playingEntry = neighbour === undefined ? null : { groupId: entry.groupId, position: neighbour }
    }

    // Only one copy of the playing item counts as playing. Unknown position: its first copy in the group.
    public isPlayingEntry(groupId: string, position: number, itemId: string): boolean {
        const entry = this._playingEntry
        if (itemId !== this.activeMediaSourceId) {
            const standIn = entry?.standIn
            return standIn?.itemId === itemId && standIn.forItemId === this.activeMediaSourceId
                && entry.groupId === groupId && entry.position === position
        }

        if (entry?.groupId === groupId && this.itemIdAt(groupId, entry.position) === itemId)
            return entry.position === position

        return (this.firstPositionOf(groupId, itemId) ?? position) === position
    }

    public updateItem(itemToUpdate: PreviewItem): void {
        this.groups = this.groups.map(group =>
            group.items.some(item => item.Id === itemToUpdate.Id)
                ? { ...group, items: group.items.map(item => item.Id === itemToUpdate.Id ? itemToUpdate : item) }
                : group
        )
    }

    // Called whenever the popup switches what it's displaying (opening, selecting a group, going back to the group list)
    public beginNewView(): number {
        return ++this._viewToken
    }

    public isCurrentView(token: number): boolean {
        return token === this._viewToken
    }
    
    public get currentViewToken(): number {
        return this._viewToken
    }
}
