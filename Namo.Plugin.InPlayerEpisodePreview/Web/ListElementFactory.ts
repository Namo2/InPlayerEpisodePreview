import {applyDescriptionReadMore, ListElementTemplate, setEntryPlaying} from "./Components/ListElementTemplate";
import {getAllEntries} from "./Components/ListEntries";
import {PreviewItem} from "./Models/PreviewData/PreviewItem";
import {ProgramDataStore} from "./Services/ProgramDataStore";
import {Group, UNKNOWN_WATCHED_COUNT} from "./Models/PreviewData/Group";
import {GroupListElementTemplate} from "./Components/GroupListElementTemplate";
import {PopupTitleTemplate} from "./Components/PopupTitleTemplate";
import {PlaybackHandler} from "./Services/PlaybackHandler";
import {Endpoints} from "./Endpoints";
import {GroupItemsResult} from "./Models/PreviewData/GroupItemsResult";
import {ItemType} from "./Models/ItemType";
import {activateSpinner, spinnerHtml} from "./Components/Spinner";
import {updateWatchedCountDom} from "./Services/DataFetcher";
import {Logger} from "./Services/Logger";
import {showsAllEntriesOpen} from "./Models/ListView";
import {isTvLayout} from "./Services/JellyfinWeb";

// Backend sends items in display order, for seasons too: specials sit within them, so IndexNumber can't sort.
// These types have no episode numbers of their own. They show the list position.
const numberByPositionTypes: Set<ItemType> = new Set([ItemType.Playlist, ItemType.BoxSet, ItemType.Folder, ItemType.Movie])

// Moves the entry to the top of its list. scrollIntoView also scrolls a page around the list, e.g. the settings page:
const scrollToTopOfList = (entry: Element): void => {
    const { scrollX, scrollY } = window
    entry.scrollIntoView({ block: "start" })
    window.scrollTo(scrollX, scrollY)
}

export class ListElementFactory {
    // Template of each rendered entry element
    private readonly templates = new WeakMap<Element, ListElementTemplate>()

    constructor(private playbackHandler: PlaybackHandler, private programDataStore: ProgramDataStore, private logger: Logger) { }

    public async createItemElements(items: PreviewItem[], parentDiv: HTMLElement, groupId: string, offset: number = 0): Promise<void> {
        const numberByPosition = numberByPositionTypes.has(this.programDataStore.type)

        for (let i: number = 0; i < items.length; i++) {
            // For Playlists/BoxSets, show the actual list position instead of the IndexNumber from their season/episode.
            const item = numberByPosition ? { ...items[i], IndexNumber: offset + i + 1, IndexNumberEnd: undefined } : items[i]
            await this.renderItem(item, parentDiv, offset + i, groupId, offset + i)
        }
    }
    
    public async prependItemElements(items: PreviewItem[], parentDiv: HTMLElement, groupId: string, offset: number): Promise<void> {
        const numberByPosition = numberByPositionTypes.has(this.programDataStore.type)

        for (let i: number = items.length - 1; i >= 0; i--) {
            const item = numberByPosition ? { ...items[i], IndexNumber: offset + i + 1, IndexNumberEnd: undefined } : items[i]
            await this.renderItem(item, parentDiv, -1, groupId, offset + i)
        }
    }

    // Reveals an item's content
    private expandItem(itemContainer: Element, markSelected: boolean, template: ListElementTemplate): void {
        itemContainer.classList.remove('hide');
        if (markSelected) itemContainer.classList.add('selectedListItem');
        applyDescriptionReadMore(itemContainer);
        template.ensureVersionsLoaded();
    }

    // Collapses all entries, then expands and selects this one
    private selectItem(entry: Element, template: ListElementTemplate): void {
        document.querySelectorAll(".previewListItemContent").forEach((element: Element): void => {
            element.classList.add('hide');
            element.classList.remove('selectedListItem');
        });

        const itemContainer: Element = entry.querySelector('.previewListItemContent');
        this.expandItem(itemContainer, true, template);
        scrollToTopOfList(entry);
    }

    // Overlay, ▶, selection, expansion and the version switch button follow the playing entry, if it is listed
    public onPlayingItemChanged(): void {
        let playingEntry: { element: HTMLElement, template: ListElementTemplate } | undefined
        for (const element of getAllEntries()) {
            const template = this.templates.get(element)
            if (!template) continue

            const isPlaying = template.isPlaying
            setEntryPlaying(element, isPlaying)
            template.onPlayingItemChanged()
            if (isPlaying) playingEntry = { element, template }
        }
        if (!playingEntry) return

        if (showsAllEntriesOpen(this.programDataStore.listView)) {
            document.querySelectorAll('.previewListItemContent.selectedListItem').forEach(element => element.classList.remove('selectedListItem'))
            playingEntry.element.querySelector('.previewListItemContent')?.classList.add('selectedListItem')
        } else {
            this.selectItem(playingEntry.element, playingEntry.template)
        }
    }

    private async renderItem(item: PreviewItem, parentDiv: HTMLElement, positionAfterIndex: number, groupId: string, position: number): Promise<void> {
        const itemListElementTemplate = new ListElementTemplate(parentDiv, positionAfterIndex, item, position, groupId,
            this.playbackHandler, this.programDataStore, () => this.onPlayingItemChanged());
        const renderedElement = itemListElementTemplate.render((e: MouseEvent) => {
            e.stopPropagation();

            // when every item is already expanded, there's nothing left to toggle
            if (showsAllEntriesOpen(this.programDataStore.listView)) return;

            this.selectItem(renderedElement, itemListElementTemplate);
        });
        this.templates.set(renderedElement, itemListElementTemplate);

        const itemNode: Element = renderedElement.querySelector('.previewListItemContent');
        const isPlaying = itemListElementTemplate.isPlaying
        if (showsAllEntriesOpen(this.programDataStore.listView)) {
            this.expandItem(itemNode, isPlaying, itemListElementTemplate);
        } else if (isPlaying) {
            this.expandItem(itemNode, true, itemListElementTemplate);
        }
    }

    // View moved on (e.g. back to the group list), or the popup is closed. A late answer has no list to go to then.
    private isViewGone(parentDiv: HTMLElement, viewToken: number): boolean {
        return !this.programDataStore.isCurrentView(viewToken) || !parentDiv.isConnected
    }

    private createSpinnerElement(): HTMLElement {
        const spinner = document.createElement('div')
        spinner.classList.add('previewScrollSpinner')
        spinner.innerHTML = spinnerHtml()
        activateSpinner(spinner)
        return spinner
    }
    
    private attachScrollPagination(
        parentDiv: HTMLElement,
        groupId: string,
        loadPage: (startIndex: number) => Promise<GroupItemsResult>,
        viewToken: number,
        initialTotalLoaded: number,
        initialTotalRecordCount: number,
        initialLoadedStartIndex: number
    ): void {
        const SCROLL_TRIGGER_DISTANCE_PX = 200

        let totalLoaded = initialTotalLoaded
        let totalRecordCount = initialTotalRecordCount
        let loadedStartIndex = initialLoadedStartIndex
        let loadingForward = false
        let loadingBackward = false

        const loadNextPage = async (): Promise<void> => {
            loadingForward = true
            const spinner = this.createSpinnerElement()
            parentDiv.appendChild(spinner)

            let loadedCount = 0
            try {
                const { items, totalRecordCount: newTotalRecordCount } = await loadPage(totalLoaded)
                if (this.isViewGone(parentDiv, viewToken)) return

                spinner.remove()
                await this.createItemElements(items, parentDiv, groupId, totalLoaded)
                totalLoaded += items.length
                totalRecordCount = newTotalRecordCount
                loadedCount = items.length
            } catch (ex: unknown) {
                this.logger.error(`Couldn't load next page of items (startIndex ${totalLoaded})`, ex)
                spinner.remove()
            } finally {
                loadingForward = false
            }
            
            if (loadedCount) 
                checkScrollPosition()
        }

        const loadPreviousPage = async (): Promise<void> => {
            loadingBackward = true
            const scrollHeightBeforeSpinner = parentDiv.scrollHeight
            const spinner = this.createSpinnerElement()
            parentDiv.insertBefore(spinner, parentDiv.firstChild)
            parentDiv.scrollTop += parentDiv.scrollHeight - scrollHeightBeforeSpinner

            const pageSize = this.programDataStore.pluginSettings.EpisodePageSize
            const newStartIndex = Math.max(0, loadedStartIndex - pageSize)

            let loadedCount = 0
            try {
                const { items } = await loadPage(newStartIndex)
                if (this.isViewGone(parentDiv, viewToken)) return

                const scrollHeightBeforePrepend = parentDiv.scrollHeight
                spinner.remove()
                await this.prependItemElements(items, parentDiv, groupId, newStartIndex)
                parentDiv.scrollTop += parentDiv.scrollHeight - scrollHeightBeforePrepend
                loadedStartIndex = newStartIndex
                loadedCount = items.length
            } catch (ex: unknown) {
                this.logger.error(`Couldn't load previous page of items (startIndex ${newStartIndex})`, ex)
                spinner.remove()
            } finally {
                loadingBackward = false
            }

            // Same as in loadNextPage
            if (loadedCount) checkScrollPosition()
        }

        const checkScrollPosition = (): void => {
            if (this.isViewGone(parentDiv, viewToken)) {
                parentDiv.removeEventListener('scroll', checkScrollPosition)
                return
            }

            const nearBottom = parentDiv.scrollTop + parentDiv.clientHeight >= parentDiv.scrollHeight - SCROLL_TRIGGER_DISTANCE_PX
            if (!loadingForward && totalLoaded < totalRecordCount && nearBottom) {
                loadNextPage()
                return
            }

            const nearTop = parentDiv.scrollTop <= SCROLL_TRIGGER_DISTANCE_PX
            if (!loadingBackward && loadedStartIndex > 0 && nearTop) {
                loadPreviousPage()
            }
        }

        parentDiv.addEventListener('scroll', checkScrollPosition)
        checkScrollPosition()
    }

    // Scrolls the selected entry, the playing one, into view. False if the list doesn't hold it.
    public scrollToSelectedItem(parentDiv: HTMLElement): boolean {
        const selected = parentDiv.querySelector('.selectedListItem')
        if (selected) scrollToTopOfList(selected.parentElement)
        return !!selected
    }

    public async createLazyItemList(
        parentDiv: HTMLElement,
        groupId: string,
        loadPage: (startIndex: number) => Promise<GroupItemsResult>,
        viewToken: number,
        initialPage?: GroupItemsResult,
        initialOffset: number = 0
    ): Promise<void> {
        const firstPage = initialPage ?? await loadPage(0)
        if (this.isViewGone(parentDiv, viewToken)) return

        await this.createItemElements(firstPage.items, parentDiv, groupId, initialOffset)

        const totalLoaded = initialOffset + firstPage.items.length
        this.attachScrollPagination(parentDiv, groupId, loadPage, viewToken, totalLoaded, firstPage.totalRecordCount, initialOffset)
        this.focusList(parentDiv)
    }

    private async fetchGroupWatchedCount(groupId: string): Promise<{ playedItemCount: number, totalItemCount: number, playedRuntimeTicks: number, totalRuntimeTicks: number }> {
        const url = ApiClient.getUrl(`/${Endpoints.BASE}${Endpoints.GROUP_WATCHED_COUNT}`
            .replace('{userId}', ApiClient.getCurrentUserId())
            .replace('{groupId}', groupId))
        const raw = await ApiClient.ajax({ type: 'GET', url, dataType: 'json' })
        return {
            playedItemCount: raw.PlayedItemCount,
            totalItemCount: raw.TotalItemCount,
            playedRuntimeTicks: raw.PlayedRuntimeTicks,
            totalRuntimeTicks: raw.TotalRuntimeTicks
        }
    }

    public async ensureGroupWatchedCount(group: Group): Promise<Group> {
        if (group.playedItemCount !== UNKNOWN_WATCHED_COUNT) return group
        return this.refreshGroupWatchedCount(group)
    }

    public async refreshGroupWatchedCount(group: Group): Promise<Group> {
        const { playedItemCount, totalItemCount, playedRuntimeTicks, totalRuntimeTicks } = await this.fetchGroupWatchedCount(group.groupId)
        this.programDataStore.setGroupWatchedCount(group.groupId, playedItemCount, totalItemCount, playedRuntimeTicks, totalRuntimeTicks)
        return { ...group, playedItemCount, totalItemCount, playedRuntimeTicks, totalRuntimeTicks }
    }

    public createGroupElements(
        groups: Group[],
        parentDiv: HTMLElement,
        currentGroupIndex: number,
        titleContainer: PopupTitleTemplate,
        loadItems: (groupId: string, startIndex: number) => Promise<GroupItemsResult>
    ): void {
        groups.sort((a, b) => a.indexNumber - b.indexNumber)

        // Invalidates any item load still in progresss
        this.programDataStore.beginNewView()

        const showActiveGroup = (): Promise<void> => this.showGroupItems(this.programDataStore.activeGroup, parentDiv, titleContainer, loadItems)
        for (let i: number = 0; i < groups.length; i++) {
            const group = new GroupListElementTemplate(parentDiv, i, groups[i], groups[i].indexNumber === currentGroupIndex, this.programDataStore.pluginSettings.ShowWatchedCount, this.programDataStore.pluginSettings.WatchCountDisplayMode)
            group.render(
                async (e: MouseEvent): Promise<void> => {
                    e.stopPropagation()
                    await this.showGroupItems(groups[i], parentDiv, titleContainer, loadItems)
                },
                showActiveGroup)

            if (this.programDataStore.pluginSettings.ShowWatchedCount && groups[i].playedItemCount === UNKNOWN_WATCHED_COUNT) {
                this.ensureGroupWatchedCount(groups[i])
                    .then(updated => updateWatchedCountDom(this.programDataStore, updated))
                    .catch((ex: unknown) => this.logger.error(`Couldn't load watched count for group ${groups[i].groupId}`, ex))
            }
        }

        this.focusList(parentDiv)
    }

    public focusList(list: HTMLElement, clicked?: Element): void {
        // The settings preview renders with this code too. Focus there would leave the settings form.
        if (!isTvLayout() || !list.closest('#previewPopup')) return

        const row = clicked
            ? clicked.closest('.previewListItem')
            : document.getElementById(`group-${this.programDataStore.activeGroupId}`)
                ?? list.querySelector('.selectedListItem')?.parentElement
                ?? list.querySelector('.previewListItem')
        row?.querySelector<HTMLElement>('.previewItemTitle')?.focus({ preventScroll: true })
    }

    private async showGroupItems(
        group: Group,
        parentDiv: HTMLElement,
        titleContainer: PopupTitleTemplate,
        loadItems: (groupId: string, startIndex: number) => Promise<GroupItemsResult>
    ): Promise<void> {
        this.programDataStore.activeGroupId = group.groupId
        titleContainer.setText(group.groupName)
        if (this.programDataStore.pluginSettings.ShowWatchedCount) {
            const storedGroup = this.programDataStore.groups.find(g => g.groupId === group.groupId) ?? group
            titleContainer.setWatchedCount(storedGroup)
            const holdsPlayingItem = storedGroup.items.some(item => item.Id === this.programDataStore.activeMediaSourceId)
            if (storedGroup.playedItemCount === UNKNOWN_WATCHED_COUNT || !holdsPlayingItem) {
                this.refreshGroupWatchedCount(storedGroup)
                    .then(updated => updateWatchedCountDom(this.programDataStore, updated))
                    .catch((ex: unknown) => this.logger.error(`Couldn't load watched count for group ${group.groupId}`, ex))
            }
        }
        titleContainer.setVisible(true)

        parentDiv.innerHTML = ''
        const viewToken = this.programDataStore.beginNewView()

        const cached = !this.programDataStore.isGroupsCacheExpired
            ? this.programDataStore.groups.find(g => g.groupId === group.groupId)
            : undefined
        const initialPage: GroupItemsResult | undefined = cached?.loadedStartIndex !== undefined
            ? { items: [...cached.items], totalRecordCount: cached.loadedTotalRecordCount ?? cached.items.length }
            : undefined
        const initialOffset = cached?.loadedStartIndex ?? 0

        try {
            await this.createLazyItemList(parentDiv, group.groupId, (startIndex) => loadItems(group.groupId, startIndex), viewToken, initialPage, initialOffset)
            if (!this.isViewGone(parentDiv, viewToken)) this.scrollToSelectedItem(parentDiv)
        } catch (ex: unknown) {
            this.logger.error(`Couldn't load items for group ${group.groupId}`, ex)
        }
    }
}
