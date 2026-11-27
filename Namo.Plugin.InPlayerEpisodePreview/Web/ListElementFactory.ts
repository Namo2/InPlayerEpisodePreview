import {applyDescriptionReadMore, ListElementTemplate} from "./Components/ListElementTemplate";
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
import {isTvLayout} from "./Services/JellyfinWeb";

// The backend returns Playlists/BoxSets and Folders in their own manual item/display order
// sorting should only apply for season-based (Episode) groups, where it reflects actual episode order.
const preserveBackendOrderTypes: Set<ItemType> = new Set([ItemType.Playlist, ItemType.BoxSet, ItemType.Folder, ItemType.Movie])

export class ListElementFactory {
    constructor(private playbackHandler: PlaybackHandler, private programDataStore: ProgramDataStore, private logger: Logger) { }

    public async createItemElements(items: PreviewItem[], parentDiv: HTMLElement, offset: number = 0): Promise<void> {
        const preserveOrder = preserveBackendOrderTypes.has(this.programDataStore.type)
        if (!preserveOrder)
            items.sort((a, b) => a.IndexNumber - b.IndexNumber)

        for (let i: number = 0; i < items.length; i++) {
            // For Playlists/BoxSets, show the actual list position instead of the IndexNumber from their season/episode.
            const item = preserveOrder ? { ...items[i], IndexNumber: offset + i + 1, IndexNumberEnd: undefined } : items[i]
            await this.renderItem(item, parentDiv, offset + i)
        }
    }
    
    public async prependItemElements(items: PreviewItem[], parentDiv: HTMLElement, offset: number): Promise<void> {
        const preserveOrder = preserveBackendOrderTypes.has(this.programDataStore.type)
        if (!preserveOrder)
            items.sort((a, b) => a.IndexNumber - b.IndexNumber)

        for (let i: number = items.length - 1; i >= 0; i--) {
            const item = preserveOrder ? { ...items[i], IndexNumber: offset + i + 1, IndexNumberEnd: undefined } : items[i]
            await this.renderItem(item, parentDiv, -1)
        }
    }

    // Reveals an item's content
    private expandItem(itemContainer: Element, markSelected: boolean, template: ListElementTemplate): void {
        itemContainer.classList.remove('hide');
        if (markSelected) itemContainer.classList.add('selectedListItem');
        applyDescriptionReadMore(itemContainer);
        template.ensureVersionsLoaded();
    }

    private async renderItem(item: PreviewItem, parentDiv: HTMLElement, positionAfterIndex: number): Promise<void> {
        const itemListElementTemplate = new ListElementTemplate(parentDiv, positionAfterIndex, item, this.playbackHandler, this.programDataStore);
        itemListElementTemplate.render((e: MouseEvent) => {
            e.stopPropagation();

            // when every item is already expanded, there's nothing left to toggle
            if (this.programDataStore.pluginSettings.ExpandAllItems) return;

            // hide item content for all existing items in the preview list
            document.querySelectorAll(".previewListItemContent").forEach((element: Element): void => {
                element.classList.add('hide');
                element.classList.remove('selectedListItem');
            });

            const itemContainer: Element = document.getElementById(`item-${item.Id}`).querySelector('.previewListItemContent');
            this.expandItem(itemContainer, true, itemListElementTemplate);

            // scroll to the selected item
            itemContainer.parentElement.scrollIntoView({ block: "start" });
        });

        const itemNode: Element = document.getElementById(`item-${item.Id}`).querySelector('.previewListItemContent');
        if (this.programDataStore.pluginSettings.ExpandAllItems) {
            this.expandItem(itemNode, item.Id === this.programDataStore.activeMediaSourceId, itemListElementTemplate);
        } else if (item.Id === this.programDataStore.activeMediaSourceId) {
            this.expandItem(itemNode, true, itemListElementTemplate);
        }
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

            try {
                const { items, totalRecordCount: newTotalRecordCount } = await loadPage(totalLoaded)
                // The view may have moved on (e.g. back to the group list) while this page was loading.
                if (!this.programDataStore.isCurrentView(viewToken)) return

                spinner.remove()
                await this.createItemElements(items, parentDiv, totalLoaded)
                totalLoaded += items.length
                totalRecordCount = newTotalRecordCount

                // The newly loaded page might still not fill the container, so re-check right away.
                checkScrollPosition()
            } catch (ex: unknown) {
                this.logger.error(`Couldn't load next page of items (startIndex ${totalLoaded})`, ex)
                spinner.remove()
            } finally {
                loadingForward = false
            }
        }

        const loadPreviousPage = async (): Promise<void> => {
            loadingBackward = true
            const scrollHeightBeforeSpinner = parentDiv.scrollHeight
            const spinner = this.createSpinnerElement()
            parentDiv.insertBefore(spinner, parentDiv.firstChild)
            parentDiv.scrollTop += parentDiv.scrollHeight - scrollHeightBeforeSpinner

            const pageSize = this.programDataStore.pluginSettings.EpisodePageSize
            const newStartIndex = Math.max(0, loadedStartIndex - pageSize)

            try {
                const { items } = await loadPage(newStartIndex)
                // The view may have moved on (e.g. back to the group list) while this page was loading.
                if (!this.programDataStore.isCurrentView(viewToken)) return

                const scrollHeightBeforePrepend = parentDiv.scrollHeight
                spinner.remove()
                await this.prependItemElements(items, parentDiv, newStartIndex)
                parentDiv.scrollTop += parentDiv.scrollHeight - scrollHeightBeforePrepend
                loadedStartIndex = newStartIndex

                checkScrollPosition()
            } catch (ex: unknown) {
                this.logger.error(`Couldn't load previous page of items (startIndex ${newStartIndex})`, ex)
                spinner.remove()
            } finally {
                loadingBackward = false
            }
        }

        const checkScrollPosition = (): void => {
            if (!this.programDataStore.isCurrentView(viewToken)) {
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

    public async createLazyItemList(
        parentDiv: HTMLElement,
        loadPage: (startIndex: number) => Promise<GroupItemsResult>,
        viewToken: number,
        initialPage?: GroupItemsResult,
        initialOffset: number = 0
    ): Promise<void> {
        const firstPage = initialPage ?? await loadPage(0)
        // The view may have moved on (e.g. back to the group list) while this page was loading.
        if (!this.programDataStore.isCurrentView(viewToken)) return

        await this.createItemElements(firstPage.items, parentDiv, initialOffset)

        const totalLoaded = initialOffset + firstPage.items.length
        this.attachScrollPagination(parentDiv, loadPage, viewToken, totalLoaded, firstPage.totalRecordCount, initialOffset)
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
        if (!isTvLayout()) return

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
            titleContainer.setWatchedCount(group)
            if (group.playedItemCount === UNKNOWN_WATCHED_COUNT) {
                this.ensureGroupWatchedCount(group)
                    .then(updated => titleContainer.setWatchedCount(updated))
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
            await this.createLazyItemList(parentDiv, (startIndex) => loadItems(group.groupId, startIndex), viewToken, initialPage, initialOffset)
        } catch (ex: unknown) {
            this.logger.error(`Couldn't load items for group ${group.groupId}`, ex)
        }
    }
}
