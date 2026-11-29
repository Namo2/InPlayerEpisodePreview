import {BaseTemplate} from "./BaseTemplate"
import {FavoriteIconTemplate} from "./QuickActions/FavoriteIconTemplate"
import {PlayStateIconTemplate} from "./QuickActions/PlayStateIconTemplate"
import {PlayIconTemplate} from "./QuickActions/PlayIconTemplate"
import {PlaybackHandler} from "../Services/PlaybackHandler"
import {ItemDetailsTemplate} from "./ItemDetails"
import {ProgramDataStore} from "../Services/ProgramDataStore"
import {PreviewItem} from "../Models/PreviewData/PreviewItem"
import {ItemType} from "../Models/ItemType"
import {adjustWatchedCount, togglePlayedStateLocally, updateEntryBlurDom, updateEntryProgressDom} from "../Services/DataFetcher"
import {ExpandedItemLayout} from "../Models/ExpandedItemLayout"
import {carryPositionOver, VersionSelectTemplate} from "./VersionSelectTemplate"
import {ItemVersion} from "../Models/PreviewData/ItemVersion"
import {escapeHtml, sanitizeHtml} from "../Services/Html"
import {entryKey} from "./ListEntries"

// Marks a rendered list entry as playing: highlight
export const setEntryPlaying = (entry: Element, isPlaying: boolean): void => {
    entry.classList.toggle('previewItemEntry-playing', isPlaying)
    entry.querySelector('.previewCardOverlay')?.classList.toggle('hide', isPlaying)
    entry.querySelector('.previewPlayButton')?.toggleAttribute('disabled', isPlaying)
}

// Show a "Show more" button if description exceeds max height
export const applyDescriptionReadMore = (itemContainer: Element): void => {
    const description = itemContainer.querySelector<HTMLElement>('.previewItemDescription')
    const readMoreButton = itemContainer.querySelector<HTMLElement>('.previewItemReadMoreButton')
    if (!description || !readMoreButton) return

    description.classList.remove('expanded')
    readMoreButton.textContent = 'Show more'

    const isOverflowing = description.scrollHeight > description.clientHeight
    readMoreButton.classList.toggle('hide', !isOverflowing)
    if (!isOverflowing) return

    readMoreButton.onclick = (e: MouseEvent): void => {
        e.stopPropagation()
        const expanded = description.classList.toggle('expanded')
        readMoreButton.textContent = expanded ? 'Show less' : 'Show more'
    }
}

// Index number span for the title row, e.g. "<span>1</span>" or "<span>1-2</span>" for a multi-episode file.
// Empty for Movies, or items without an IndexNumber.
const indexNumberHtml = (item: PreviewItem, groupType: ItemType): string => {
    if (!item.IndexNumber || groupType === ItemType.Movie) return ''

    if (item.IndexNumberEnd && item.IndexNumberEnd !== item.IndexNumber) {
        return `<span>${item.IndexNumber}-${item.IndexNumberEnd}</span>`
    }

    return `<span>${item.IndexNumber}</span>`
}

// Null without a tag: the item has no primary image, a request would only get a 404
const primaryImageUrl = (itemId: string, imageTag?: string): string | null =>
    imageTag ? `../Items/${itemId}/Images/Primary?tag=${imageTag}` : null

export class ListElementTemplate extends BaseTemplate {
    private readonly key: string
    private readonly quickActionContainer: HTMLElement
    private playStateIcon: PlayStateIconTemplate
    private favoriteIcon: FavoriteIconTemplate
    private playIcon?: PlayIconTemplate
    private versionSelect?: VersionSelectTemplate
    private versions: ItemVersion[] = []
    private hasUserDataPerVersion: boolean = false
    private versionsLoad?: Promise<void>
    // Version this item plays in the current session
    private playingVersionId?: string
    private element?: HTMLElement

    // position: absolute position in the group. onPlaybackStart: this entry became the playing one.
    constructor(container: HTMLElement, positionAfterIndex: number, private item: PreviewItem,
                public readonly position: number, public readonly groupId: string,
                private playbackHandler: PlaybackHandler, private programDataStore: ProgramDataStore,
                private onPlaybackStart: () => void) {
        super(container, positionAfterIndex)
        this.key = entryKey(item.Id, position)
        this.setElementId(`item-${this.key}`)

        // create temp quick action container
        this.quickActionContainer = document.createElement('div')

        // create quick actions
        this.playStateIcon = new PlayStateIconTemplate(this.quickActionContainer, -1, this.item, this.key)
        this.favoriteIcon = new FavoriteIconTemplate(this.quickActionContainer, 0, this.item, this.key)
        if (!this.programDataStore.pluginSettings.ExpandAllItems)
            this.playIcon = new PlayIconTemplate(this.quickActionContainer, -1, this.item, this.key, this.isPlaying)
    }

    public get itemId(): string {
        return this.item.Id
    }

    public get isPlaying(): boolean {
        return this.programDataStore.isPlayingEntry(this.groupId, this.position, this.item.Id)
    }

    getTemplate(): string {
        // add quick actions
        this.playStateIcon.render()
        this.favoriteIcon.render()
        this.playIcon?.render()

        // add item details/info
        const detailsContainer: HTMLDivElement = document.createElement('div')
        const details: ItemDetailsTemplate = new ItemDetailsTemplate(detailsContainer, -1, this.item, this.key)
        details.render()

        const imageUrl: string | null = primaryImageUrl(this.item.Id, this.item.PrimaryImageTag)

        const shouldBlur: boolean = !(this.programDataStore.pluginSettings.OnlyBlurUnwatched && this.item.UserData.Played)

        // Only takes effect while every item is force-expanded
        const useSideBySideLayout: boolean = this.programDataStore.pluginSettings.ExpandAllItems
            && this.programDataStore.pluginSettings.ExpandedItemLayout === ExpandedItemLayout.SideBySide

        const indexNumber: string = indexNumberHtml(this.item, this.programDataStore.type)

        // language=HTML
        const titleRow: string = `
            <div class="previewItemContainer flex">
                <button class="listItem previewItemTitle${indexNumber ? '' : ' previewItemTitle-noIndex'}" type="button">
                    ${indexNumber}
                    <div class="listItemBody actionsheetListItemBody">
                        <span class="actionSheetItemText">${escapeHtml(this.item.Name)}</span>
                    </div>
                </button>
                <div class="previewQuickActionContainer flex">
                    ${this.quickActionContainer.innerHTML}
                </div>
            </div>
        `

        // language=HTML
        const imageCard: string = `
            <div class="card overflowBackdropCard card-hoverable card-withuserdata previewItemImageCard">
                <div class="cardBox">
                    <div class="cardScalable">
                        <div class="cardPadder cardPadder-overflowBackdrop lazy-hidden-children">
                            <span class="cardImageIcon material-icons tv" aria-hidden="true"/>
                        </div>
                        <button id="previewItemImageCard-${this.key}"
                                class="cardImageContainer cardContent itemAction lazy blurhashed lazy-image-fadein-fast previewItemImage ${this.programDataStore.pluginSettings.BlurThumbnail && shouldBlur ? 'blur' : ''}"
                                data-action="link"
                                style="${imageUrl ? `background-image: url('${imageUrl}')` : ''}">
                        </button>
                        ${this.programDataStore.pluginSettings.ShowWatchProgress && this.item.UserData.PlayedPercentage ?
                            `<div class="innerCardFooter fullInnerCardFooter innerCardFooterClear itemProgressBar">
                                <div class="itemProgressBarForeground"
                                    style="width:${this.item.UserData.PlayedPercentage}%;">
                                </div>
                            </div>` : ''
                        }
                        <div id="cardOverlay-${this.key}"
                             class="cardOverlayContainer itemAction previewCardOverlay ${this.isPlaying ? 'hide' : ''}"
                             data-action="link">
                            <button id="start-item-${this.key}"
                                    is="paper-icon-button-light"
                                    class="cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light cardOverlayFab-primary previewStartButton"
                                    data-action="resume">
                                <span class="material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover play_arrow"
                                    aria-hidden="true"/>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `

        // language=HTML
        const descriptionBlock: string = `
            <span class="previewItemDescription ${this.programDataStore.pluginSettings.BlurDescription && shouldBlur ? 'blur' : ''}">
                ${sanitizeHtml(this.item.Description)}
            </span>
            <button type="button" class="previewItemReadMoreButton hide">Show more</button>
        `

        // language=HTML
        const contentRow: string = useSideBySideLayout ? `
            <div class="flex previewItemContentRow">
                ${imageCard}
                <div class="previewItemDescriptionColumn">
                    ${titleRow}
                    ${detailsContainer.innerHTML}
                    ${descriptionBlock}
                </div>
            </div>
        ` : `
            ${detailsContainer.innerHTML}
            <div class="flex previewItemContentRow">
                ${imageCard}
                <div class="previewItemDescriptionColumn">
                    ${descriptionBlock}
                </div>
            </div>
        `

        // language=HTML
        return `
            <div id="${this.getElementId()}"
                 class="listItem listItem-button actionSheetMenuItem emby-button previewListItem previewItemEntry${useSideBySideLayout ? ' previewListItem-sideBySide' : ''}${this.isPlaying ? ' previewItemEntry-playing' : ''}"
                 is="emby-button"
                 data-id="${this.item.Id}">
                ${useSideBySideLayout ? '' : titleRow}
                <div class="previewListItemContent hide">
                    ${contentRow}
                </div>
            </div>
        `
    }

    public render(clickHandler: Function): HTMLElement {
        const renderedElement: HTMLElement = this.addElementToContainer()
        this.element = renderedElement
        renderedElement.addEventListener('click', (e) => clickHandler(e))

        renderedElement.querySelector('.previewPlayStateButton')?.addEventListener('click', (e: MouseEvent) => {
            e.stopPropagation()
            togglePlayedStateLocally(this.programDataStore, this.item.Id)
        })

        renderedElement.querySelector('.previewItemDescription')
            ?.addEventListener('click', (e: MouseEvent) => e.stopPropagation())

        const startPlayback = async (e: MouseEvent): Promise<void> => {
            e.stopPropagation()
            if (this.versions.length) {
                await this.playSelectedVersion()
                return
            }

            const resumeVersion = await this.getResumeVersion()
            if (resumeVersion) {
                this.startVersion(resumeVersion)
                return
            }

            // Position can have changed since this entry was rendered
            const currentItem = this.programDataStore.getItemById(this.item.Id) ?? this.item
            this.markPlaying()
            void this.playbackHandler.play(this.item.Id, currentItem.UserData.PlaybackPositionTicks, undefined, this.groupId, this.position)
            if (this.programDataStore.pluginSettings.AutoClosePreview)
                document.getElementById('previewPopup')?.remove()
        }
        renderedElement.querySelector('.previewStartButton')?.addEventListener('click', startPlayback)
        renderedElement.querySelector('.previewPlayButton')?.addEventListener('click', startPlayback)

        if (this.programDataStore.pluginSettings.ShowAlternateVersions && (this.item.MediaSourceCount ?? 0) > 1)
            this.renderVersionSelect()

        return renderedElement
    }

    // Playing entry changed. Switch button is off only for the playing version.
    public onPlayingItemChanged(): void {
        if (this.versions.length)
            this.versionSelect.setButtonEnabled(!(this.isPlaying && this.versionSelect.selectedVersionId === this.playingVersionId))
    }

    // Versions load once the item gets expanded
    public ensureVersionsLoaded(): void {
        if (!this.versionSelect || this.versionsLoad) return
        this.versionsLoad = this.loadVersions()
    }

    // Started entry plays next, also a second copy of the playing item
    private markPlaying(): void {
        this.programDataStore.setPlayingEntry(this.groupId, this.position)
        this.onPlaybackStart()
    }

    private renderVersionSelect(): void {
        const detailsElement = this.element?.querySelector<HTMLElement>('.previewItemDetails')
        if (!detailsElement) return

        this.versionSelect = new VersionSelectTemplate(detailsElement, detailsElement.children.length - 1, this.key, this.item.MediaSourceCount)
        this.versionSelect.render(
            (versionId: string) => this.showVersion(versionId),
            () => this.playSelectedVersion())
    }

    private async loadVersions(): Promise<void> {
        const result = await this.playbackHandler.getVersions(this.item.Id)
        // Popup closed while this was loading
        if (!this.versionSelect.getElement()?.isConnected) return

        if (!result || result.Versions.length < 2) {
            this.versionSelect.remove()
            return
        }

        this.versions = result.Versions
        this.hasUserDataPerVersion = result.HasUserDataPerVersion
        // Unknown playing version: first one is the server's default
        const selectedVersion = (this.isPlaying && this.versions.find(v => v.Id === result.ActiveVersionId)) || this.versions[0]
        this.versionSelect.setVersions(this.versions, selectedVersion.Id)

        if (this.isPlaying) {
            const item = this.programDataStore.getItemById(this.item.Id)
            if (item) this.setPlayingVersion(selectedVersion, item.UserData.PlaybackPositionTicks)
        }
        this.showVersion(selectedVersion.Id)
    }

    // Jellyfin v12 saves progress on the played version. The listed item knows only its own progress.
    // Server lists a version with progress first, most recently played one.
    private async getResumeVersion(): Promise<ItemVersion | undefined> {
        if ((this.item.MediaSourceCount ?? 0) < 2) return undefined

        const result = await this.playbackHandler.getVersions(this.item.Id)
        const firstVersion = result?.Versions[0]
        return result?.HasUserDataPerVersion && firstVersion?.Item.UserData.PlaybackPositionTicks ? firstVersion : undefined
    }

    private async playSelectedVersion(): Promise<void> {
        const versionId = this.versionSelect.selectedVersionId
        // Playing entry starts at the video's position. Otherwise the saved one counts.
        // It can have changed since the versions loaded, e.g. by a played toggle.
        const current = this.isPlaying ? null : await this.playbackHandler.getVersions(this.item.Id)
        const version = current?.Versions.find(v => v.Id === versionId) ?? this.versions.find(v => v.Id === versionId)
        if (version) this.startVersion(version)
    }

    private startVersion(version: ItemVersion): void {
        const isPlaying = this.isPlaying
        if (isPlaying && version.Id === this.playingVersionId) return

        const videoElement = document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')
        const positionTicks = isPlaying && videoElement
            ? Math.floor(videoElement.currentTime * 10_000_000)
            : version.Item.UserData.PlaybackPositionTicks

        // Item becomes the playing one, its store data must match the started version for progress tracking
        this.setPlayingVersion(version, positionTicks)
        this.markPlaying()
        this.showVersion(version.Id)

        if (isPlaying) this.programDataStore.restartingItemId = this.item.Id
        void this.playbackHandler.play(this.item.Id, positionTicks, version.Id, this.groupId, this.position).then(started => {
            // No restart follows. The next stop report counts again.
            if (!started && this.programDataStore.restartingItemId === this.item.Id) this.programDataStore.restartingItemId = null
        })
        if (this.programDataStore.pluginSettings.AutoClosePreview)
            document.getElementById('previewPopup')?.remove()
    }

    // Stores runtime, progress and played state of the playing version on this item
    private setPlayingVersion(version: ItemVersion, positionTicks: number): void {
        this.playingVersionId = version.Id
        // Without loaded versions the select holds a placeholder, or doesn't exist.
        if (this.versions.length) this.versionSelect.setPlayingVersion(version.Id)

        const item = this.programDataStore.getItemById(this.item.Id)
        if (!item) return

        const runTimeTicks = version.Item.RunTimeTicks || item.RunTimeTicks
        const played = version.Item.UserData.Played
        this.programDataStore.updateItem({
            ...item,
            RunTimeTicks: runTimeTicks,
            UserData: {
                ...item.UserData,
                PlaybackPositionTicks: positionTicks,
                PlayedPercentage: runTimeTicks ? (positionTicks / runTimeTicks) * 100 : item.UserData.PlayedPercentage,
                Played: played
            }
        })
        adjustWatchedCount(this.programDataStore, item, item.UserData.Played, played, item.UserData.PlaybackPositionTicks, positionTicks)
    }

    // Renders the given version's data into this entry. Display only, playback stays untouched.
    private showVersion(versionId: string): void {
        const version = this.versions.find(v => v.Id === versionId)
        const element = this.element
        if (!version || !element?.isConnected) return

        const isPlayingVersion = this.isPlaying && version.Id === this.playingVersionId
        const storeItem = this.programDataStore.getItemById(this.item.Id) ?? this.item
        const displayItem: PreviewItem = isPlayingVersion
            ? { ...version.Item, Id: this.item.Id, RunTimeTicks: storeItem.RunTimeTicks, UserData: storeItem.UserData }
            : this.isPlaying
                ? carryPositionOver({ ...version.Item, Id: this.item.Id }, storeItem.UserData.PlaybackPositionTicks)
                : { ...version.Item, Id: this.item.Id }

        const title = element.querySelector('.previewItemTitle .actionSheetItemText')
        if (title) title.textContent = displayItem.Name ?? ''

        const detailsElement = element.querySelector('.previewItemDetails')
        const versionRow = this.versionSelect.getElement()
        if (detailsElement && versionRow) {
            const detailsContainer = document.createElement('div')
            new ItemDetailsTemplate(detailsContainer, -1, displayItem, this.key).render()
            Array.from(detailsElement.children).filter(child => child !== versionRow).forEach(child => child.remove())
            versionRow.before(...Array.from(detailsContainer.firstElementChild.children))
        }

        // Version without own image keeps the listed item's image
        const [imageItemId, imageTag] = version.Item.PrimaryImageTag
            ? [version.Item.Id, version.Item.PrimaryImageTag]
            : [this.item.Id, this.item.PrimaryImageTag]
        const imageCard = element.querySelector<HTMLElement>('.previewItemImage')
        const imageUrl = primaryImageUrl(imageItemId, imageTag)
        if (imageCard) imageCard.style.backgroundImage = imageUrl ? `url('${imageUrl}')` : ''

        const description = element.querySelector('.previewItemDescription')
        const content = element.querySelector('.previewListItemContent')
        if (description && content) {
            description.innerHTML = sanitizeHtml(displayItem.Description)
            applyDescriptionReadMore(content)
        }

        updateEntryProgressDom(this.programDataStore, element, displayItem.UserData.PlayedPercentage ?? 0)
        updateEntryBlurDom(this.programDataStore, element, displayItem.UserData.Played)

        const quickActionsMatchVersion = !this.hasUserDataPerVersion || version.Id === this.item.Id
        element.querySelectorAll('.previewPlayStateButton, .previewFavoriteButton')
            .forEach(button => button.toggleAttribute('disabled', !quickActionsMatchVersion))

        this.versionSelect.setButtonEnabled(!isPlayingVersion)
    }
}
