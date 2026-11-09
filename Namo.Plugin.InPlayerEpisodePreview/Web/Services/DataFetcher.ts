import {ProgramDataStore} from "./ProgramDataStore";
import {PreviewItem} from "../Models/PreviewData/PreviewItem";
import {Group} from "../Models/PreviewData/Group";
import {nextWatchCountDisplayMode, renderWatchedCountInnerHtml} from "../Models/PreviewData/WatchProgress";
import {updateEndTimeDisplay} from "../Components/ItemDetails";
import {isShowingOtherVersion} from "../Components/VersionSelectTemplate";
import {getItemEntries} from "../Components/ListEntries";

type UserDataChangedEntry = {
    ItemId: string
    Played: boolean
    IsFavorite: boolean
    PlaybackPositionTicks: number
    PlayedPercentage?: number
}

type WebSocketMessage = {
    MessageType: string
    Data: any
}

export function renderWatchedCountInto(programDataStore: ProgramDataStore, element: HTMLElement, group: Group): void {
    const mode = element.dataset.mode !== undefined ? Number(element.dataset.mode) : programDataStore.pluginSettings.WatchCountDisplayMode
    element.innerHTML = renderWatchedCountInnerHtml(group, mode)
}

export function cycleWatchedCountMode(programDataStore: ProgramDataStore, element: HTMLElement, group: Group): void {
    const current = element.dataset.mode !== undefined ? Number(element.dataset.mode) : programDataStore.pluginSettings.WatchCountDisplayMode
    element.dataset.mode = String(nextWatchCountDisplayMode(current, programDataStore.pluginSettings.WatchCountDisplayMode))
    renderWatchedCountInto(programDataStore, element, group)
}

export function updateWatchedCountDom(programDataStore: ProgramDataStore, group: Group): void {
    if (group.groupId === programDataStore.activeGroupId) {
        const popupWatchedCount = document.getElementById('popupTitleContainer')?.querySelector<HTMLElement>('.previewGroupWatchedCount')
        if (popupWatchedCount) renderWatchedCountInto(programDataStore, popupWatchedCount, group)
    }

    const groupListWatchedCount = document.getElementById(`group-${group.groupId}`)?.querySelector<HTMLElement>('.previewGroupWatchedCount')
    if (groupListWatchedCount) renderWatchedCountInto(programDataStore, groupListWatchedCount, group)
}

export function updateEntryBlurDom(programDataStore: ProgramDataStore, entry: Element, played: boolean): void {
    const settings = programDataStore.pluginSettings
    const shouldBlur = !(settings.OnlyBlurUnwatched && played)
    entry.querySelector('.previewItemImage')?.classList.toggle('blur', settings.BlurThumbnail && shouldBlur)
    entry.querySelector('.previewItemDescription')?.classList.toggle('blur', settings.BlurDescription && shouldBlur)
}

export function updateBlurDom(programDataStore: ProgramDataStore, itemId: string, played: boolean): void {
    for (const entry of getItemEntries(itemId))
        updateEntryBlurDom(programDataStore, entry, played)
}

// Updates or creates the progress bar of a rendered list entry
export const updateEntryProgressDom = (programDataStore: ProgramDataStore, entry: Element, percentage: number): void => {
    if (!programDataStore.pluginSettings.ShowWatchProgress)
        return

    if (!percentage) {
        entry.querySelector('.itemProgressBar')?.remove()
        return
    }

    const foreground = entry.querySelector<HTMLElement>('.itemProgressBarForeground')
    if (foreground) {
        foreground.style.width = `${percentage}%`
        return
    }

    entry.querySelector('.previewCardOverlay')?.insertAdjacentHTML('beforebegin',
        `<div class="innerCardFooter fullInnerCardFooter innerCardFooterClear itemProgressBar">
            <div class="itemProgressBarForeground" style="width:${percentage}%;"></div>
        </div>`)
}

// Shows a position that doesn't come from the video element
function updateSavedPositionDom(programDataStore: ProgramDataStore, item: PreviewItem): void {
    for (const entry of getItemEntries(item.Id)) {
        if (isShowingOtherVersion(entry)) continue

        updateEntryProgressDom(programDataStore, entry, item.UserData.PlayedPercentage ?? 0)
        updateEndTimeDisplay(entry, item)
    }
}

// Video element owns the position of the playing item
function isItemPlaying(programDataStore: ProgramDataStore, itemId: string): boolean {
    const videoElement = document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')
    return itemId === programDataStore.activeMediaSourceId && !!videoElement && !videoElement.ended
}

function playedRuntimeContribution(item: PreviewItem, played: boolean, playbackPositionTicks: number): number {
    return played ? (item.RunTimeTicks ?? 0) : playbackPositionTicks
}

export function adjustWatchedCount(
    programDataStore: ProgramDataStore,
    item: PreviewItem,
    wasPlayed: boolean,
    isPlayed: boolean,
    oldPlaybackPositionTicks: number,
    newPlaybackPositionTicks: number
): void {
    if (!programDataStore.pluginSettings.ShowWatchedCount) return

    const deltaPlayedCount = Number(isPlayed) - Number(wasPlayed)
    const deltaPlayedRuntimeTicks =
        playedRuntimeContribution(item, isPlayed, newPlaybackPositionTicks) -
        playedRuntimeContribution(item, wasPlayed, oldPlaybackPositionTicks)
    if (deltaPlayedCount === 0 && deltaPlayedRuntimeTicks === 0) return

    for (const updatedGroup of programDataStore.adjustGroupWatchStats(item.Id, deltaPlayedCount, deltaPlayedRuntimeTicks))
        updateWatchedCountDom(programDataStore, updatedGroup)
}

export function togglePlayedStateLocally(programDataStore: ProgramDataStore, itemId: string): void {
    const item: PreviewItem = programDataStore.getItemById(itemId)
    if (!item) return

    const wasPlayed = item.UserData.Played
    const isPlayed = !wasPlayed
    const isPlaying = isItemPlaying(programDataStore, itemId)
    const oldPlaybackPositionTicks = item.UserData.PlaybackPositionTicks
    // Server clears the position in both directions
    const newPlaybackPositionTicks = isPlaying ? oldPlaybackPositionTicks : 0

    const updatedItem: PreviewItem = {
        ...item,
        UserData: {
            ...item.UserData,
            Played: isPlayed,
            PlaybackPositionTicks: newPlaybackPositionTicks,
            PlayedPercentage: isPlaying ? item.UserData.PlayedPercentage : 0
        }
    }
    programDataStore.updateItem(updatedItem)
    if (!isPlaying) updateSavedPositionDom(programDataStore, updatedItem)
    updateBlurDom(programDataStore, itemId, isPlayed)
    adjustWatchedCount(programDataStore, item, wasPlayed, isPlayed, oldPlaybackPositionTicks, newPlaybackPositionTicks)
}

// A stop report can arrive before the video moves on. The kept position would stay, nothing else clears it.
export function onPlayingItemLeft(programDataStore: ProgramDataStore, itemId: string): void {
    const wasFinished = programDataStore.finishedOnServerItemId === itemId
    programDataStore.finishedOnServerItemId = null
    if (!wasFinished) return

    const item: PreviewItem = programDataStore.getItemById(itemId)
    if (!item) return

    const updatedItem: PreviewItem = { ...item, UserData: { ...item.UserData, PlaybackPositionTicks: 0, PlayedPercentage: 0 } }
    programDataStore.updateItem(updatedItem)
    updateSavedPositionDom(programDataStore, updatedItem)
    adjustWatchedCount(programDataStore, item, item.UserData.Played, item.UserData.Played, item.UserData.PlaybackPositionTicks, 0)
}

export class DataFetcher {
    constructor(private programDataStore: ProgramDataStore) {
        // jellyfin-web 12 no longer fires 'message'. Only 12 has subscribe.
        if (ApiClient.subscribe)
            ApiClient.subscribe(['UserDataChanged'], (message: WebSocketMessage): void => this.onMessage(message))
        else
            Events.on(ApiClient, 'message', (_event, message: WebSocketMessage): void => this.onMessage(message))
    }

    private onMessage(message: WebSocketMessage): void {
        if (message.MessageType !== 'UserDataChanged') return
        if (message.Data.UserId !== ApiClient.getCurrentUserId()) return

        const userDataList: UserDataChangedEntry[] = message.Data.UserDataList ?? []
        for (const userData of userDataList) {
            const item: PreviewItem = this.programDataStore.getItemById(userData.ItemId)
            if (!item) continue

            const wasPlayed = item.UserData.Played
            const oldPlaybackPositionTicks = item.UserData.PlaybackPositionTicks
            // Video element owns the position of the playing item. Server sends 0 once the item counts as played.
            const isPlaying = isItemPlaying(this.programDataStore, userData.ItemId)
            const playbackPositionTicks = isPlaying ? oldPlaybackPositionTicks : userData.PlaybackPositionTicks
            const updatedItem: PreviewItem = {
                ...item,
                UserData: {
                    ...item.UserData,
                    Played: userData.Played,
                    IsFavorite: userData.IsFavorite,
                    PlaybackPositionTicks: playbackPositionTicks,
                    PlayedPercentage: isPlaying ? item.UserData.PlayedPercentage : userData.PlayedPercentage
                }
            }
            this.programDataStore.updateItem(updatedItem)

            if (isPlaying)
                this.programDataStore.finishedOnServerItemId = userData.Played && !userData.PlaybackPositionTicks ? userData.ItemId : null
            else
                updateSavedPositionDom(this.programDataStore, updatedItem)

            updateBlurDom(this.programDataStore, userData.ItemId, userData.Played)
            adjustWatchedCount(this.programDataStore, item, wasPlayed, userData.Played, oldPlaybackPositionTicks, playbackPositionTicks)
        }
    }
}
