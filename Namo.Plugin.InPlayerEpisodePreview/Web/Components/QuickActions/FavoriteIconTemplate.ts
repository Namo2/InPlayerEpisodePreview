import {BaseTemplate} from "../BaseTemplate"
import {PreviewItem} from "../../Models/PreviewData/PreviewItem"
import {showFocusClass} from "../../Services/JellyfinWeb"

export class FavoriteIconTemplate extends BaseTemplate {
    constructor(container: HTMLElement, positionAfterIndex: number, private item: PreviewItem, entryKey: string) {
        super(container, positionAfterIndex)
        this.setElementId(`favoriteButton-${entryKey}`)
    }

    getTemplate(): string {
        // Classes as emby-ratingbutton sets them. That element isn't registered on every page, e.g. the settings page.
        const isFavorite: boolean = this.item?.UserData?.IsFavorite ?? false
        // language=HTML
        return `
            <button id="${this.getElementId()}"
                    is="emby-ratingbutton"
                    type="button"
                    class="itemAction paper-icon-button-light emby-button${showFocusClass()} previewFavoriteButton${isFavorite ? ' ratingbutton-withrating' : ''}"
                    data-action="none"
                    data-id="${this.item?.Id ?? ''}"
                    data-serverid="${this.item?.ServerId ?? ''}"
                    data-itemtype="Episode"
                    data-likes=""
                    data-isfavorite="${this.item?.UserData?.IsFavorite ?? false}"
                    title="Add to favorites">
                <span class="material-icons favorite${isFavorite ? ' ratingbutton-icon-withrating' : ''}"></span>
            </button>
        `
    }

    public render(): void {
        this.addElementToContainer()
    }
}
