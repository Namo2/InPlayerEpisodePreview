import {ListElementFactory} from "../ListElementFactory";
import {ProgramDataStore} from "../Services/ProgramDataStore";
import {PlaybackHandler} from "../Services/PlaybackHandler";
import {Logger} from "../Services/Logger";
import {PopupTitleTemplate} from "../Components/PopupTitleTemplate";
import {cycleWatchedCountMode} from "../Services/DataFetcher";
import {DefaultPluginSettings, PluginSettings} from "../Models/PluginSettings";
import {ListView} from "../Models/ListView";
import {effectiveListView} from "../Services/MobileLayout";
import {ItemType} from "../Models/ItemType";
import {Group} from "../Models/PreviewData/Group";
import {GroupItemsResult} from "../Models/PreviewData/GroupItemsResult";
import {ItemVersionsResult} from "../Models/PreviewData/ItemVersion";
import {SAMPLE_ACTIVE_GROUP_ID, SAMPLE_PLAYING_ITEM_ID, sampleGroups, sampleScene, sampleVersions} from "./SampleData";

import './SettingsPreview.css'

export type SettingsPreview = {
    // Renders the popup again with these settings. Missing ones keep their default.
    update(settings: Partial<PluginSettings>): void
}

// Starts nothing. Versions come from the sample data.
class SamplePlaybackHandler extends PlaybackHandler {
    constructor(private store: () => ProgramDataStore) {
        super(new Logger())
    }

    async play(): Promise<boolean> {
        return false
    }

    async getVersions(itemId: string): Promise<ItemVersionsResult | null> {
        const item = this.store().getItemById(itemId)
        return item ? sampleVersions(item) : null
    }
}

// Sample groups know their watched counts. No server request.
class SampleListElementFactory extends ListElementFactory {
    public async refreshGroupWatchedCount(group: Group): Promise<Group> {
        return group
    }
}

// Buttons that start playback or save user data. With sample ids they would reach the server.
const BLOCKED_ACTIONS = '.itemAction, .previewVersionPlayButton'

// Same markup as DialogContainerTemplate, without its ids: the player's code looks for those.
// A sample scene stands in for the video behind it.
const POPUP_TEMPLATE = `
    <div class="previewSettingsPreview">
        <div class="previewSettingsStage" style="background-image: url('${sampleScene(205)}')">
            <div class="dialogBackdrop dialogBackdropOpened"></div>
            <div class="dialogContainer">
                <div class="focuscontainer dialog actionsheet-not-fullscreen actionSheet centeredDialog opened previewPopup actionSheetContent">
                    <div class="actionSheetScroller scrollY previewPopupScroller"></div>
                </div>
            </div>
        </div>
    </div>
`

export function createSettingsPreview(container: HTMLElement): SettingsPreview {
    const logger = new Logger()
    let settings: PluginSettings = DefaultPluginSettings
    let store: ProgramDataStore = new ProgramDataStore()
    let renderedListView: ListView | undefined

    container.addEventListener('click', (event: MouseEvent): void => {
        const target = event.target as HTMLElement
        // Like the player: a click on the watched count cycles its format, it doesn't open the group list
        const watchedCount = target.closest<HTMLElement>('.previewGroupWatchedCount')
        if (watchedCount) {
            event.stopPropagation()
            const groupElement = watchedCount.closest<HTMLElement>('[id^="group-"]')
            const group = groupElement ? store.groups.find(g => `group-${g.groupId}` === groupElement.id) : store.activeGroup
            if (group) cycleWatchedCountMode(store, watchedCount, group)
            return
        }

        if (target.closest(BLOCKED_ACTIONS)) {
            event.stopPropagation()
            event.preventDefault()
        }
    }, true)

    const render = async (): Promise<void> => {
        const previousScroller = container.querySelector<HTMLElement>('.previewPopupScroller')
        // Like the player, on a phone too
        const listView = effectiveListView(settings)
        const keepScrollTop = previousScroller && renderedListView === listView ? previousScroller.scrollTop : undefined
        renderedListView = listView

        // New elements per render: a render still in progress writes into the old, detached ones
        container.innerHTML = POPUP_TEMPLATE
        const popup = container.querySelector<HTMLElement>('.previewPopup')
        const scroller = container.querySelector<HTMLElement>('.previewPopupScroller')

        const renderStore = new ProgramDataStore()
        store = renderStore
        renderStore.pluginSettings = settings
        renderStore.listView = listView
        renderStore.groups = sampleGroups()
        renderStore.type = ItemType.Series
        renderStore.markGroupsFetched()
        renderStore.activeMediaSourceId = SAMPLE_PLAYING_ITEM_ID
        renderStore.activeGroupId = SAMPLE_ACTIVE_GROUP_ID
        renderStore.setPlayingEntry(SAMPLE_ACTIVE_GROUP_ID, renderStore.activeGroup.items.findIndex(item => item.Id === SAMPLE_PLAYING_ITEM_ID))

        const factory = new SampleListElementFactory(new SamplePlaybackHandler(() => renderStore), renderStore, logger)
        const loadItems = async (groupId: string, startIndex: number): Promise<GroupItemsResult> => {
            const items = renderStore.groups.find(group => group.groupId === groupId)?.items ?? []
            return { items: items.slice(startIndex), totalRecordCount: items.length }
        }

        const title = new PopupTitleTemplate(popup, -1, renderStore)
        title.render((e: MouseEvent): void => {
            e.stopPropagation()
            title.setVisible(false)
            scroller.innerHTML = ''
            factory.createGroupElements(renderStore.groups, scroller, renderStore.activeGroup.indexNumber, title, loadItems)
        })
        title.setSwitchable(true)
        title.setVisible(true)

        const group = renderStore.activeGroup
        await factory.createLazyItemList(scroller, group.groupId, startIndex => loadItems(group.groupId, startIndex),
            renderStore.beginNewView(), { items: [...group.items], totalRecordCount: group.items.length })
        title.setText(group.groupName)
        title.setWatchedCount(group)

        // Same view after a change that keeps the layout. Otherwise like opening the popup: playing entry on top.
        if (keepScrollTop !== undefined) scroller.scrollTop = keepScrollTop
        else factory.scrollToSelectedItem(scroller)
    }

    // One render at a time: some templates find their elements in the document, a replaced popup isn't there.
    // Changes during a render make one more render with the latest settings.
    let rendering: Promise<void> = Promise.resolve()
    let renderQueued = false

    return {
        update(changed: Partial<PluginSettings>): void {
            settings = { ...DefaultPluginSettings, ...changed }
            if (renderQueued) return

            renderQueued = true
            rendering = rendering
                .then(() => {
                    renderQueued = false
                    return render()
                })
                .catch((ex: unknown) => logger.error("Couldn't render the settings preview", ex))
        },
    }
}
