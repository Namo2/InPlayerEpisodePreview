import {BaseTemplate} from "./BaseTemplate";
import {PreviewItem} from "../Models/PreviewData/PreviewItem";

function getCurrentPlaybackRate(): number {
    return document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')?.playbackRate || 1;
}

function zeroPad(num: number, places: number = 2): string {
    return String(num).padStart(places, '0');
}

export function formatEndTime(runtimeTicks: number, playbackPositionTicks: number): string {
    // convert from ticks (100ns units) to milliseconds
    runtimeTicks /= 10000;
    playbackPositionTicks /= 10000;

    const remainingMs: number = (runtimeTicks - playbackPositionTicks) / getCurrentPlaybackRate();

    let ticks: number = Date.now() + remainingMs;
    ticks -= (new Date()).getTimezoneOffset() * 60 * 1000; // adjust for timezone

    let hours: string = zeroPad(Math.floor((ticks / 1000 / 3600) % 24));
    let minutes: string = zeroPad(Math.floor((ticks / 1000 / 60) % 60));

    return `Ends at ${hours}:${minutes}`;
}

export function updateEndTimeDisplay(entry: Element, item: PreviewItem): void {
    const element = entry.querySelector('.endsAt')
    if (!element || !item.RunTimeTicks) return

    element.textContent = formatEndTime(item.RunTimeTicks, item.UserData.PlaybackPositionTicks)
}

export class ItemDetailsTemplate extends BaseTemplate {
    constructor(container: HTMLElement, positionAfterIndex: number, private item: PreviewItem, entryKey: string) {
        super(container, positionAfterIndex);
        this.setElementId(`itemDetails-${entryKey}`);
    }

    getTemplate(): string {
        // language=HTML
        return `
            <div id="${this.getElementId()}" class="itemMiscInfo itemMiscInfo-primary previewItemDetails">
                ${this.item.PremiereDate ? `<div class="mediaInfoItem">
                    ${(new Date(this.item.PremiereDate)).toLocaleDateString(this.getLocale())}
                </div>` : ''}
                ${this.item.RunTimeTicks ? `<div class="mediaInfoItem">${this.formatRunTime(this.item.RunTimeTicks)}</div>` : ''}
                ${this.item.CommunityRating ? `<div class="starRatingContainer mediaInfoItem">
                    <span class="material-icons starIcon star" aria-hidden="true"></span>
                    ${this.item.CommunityRating.toFixed(1)}
                </div>` : ''}
                ${this.item.CriticRating ? `<div class="mediaInfoItem mediaInfoCriticRating ${this.item.CriticRating >= 60 ? 'mediaInfoCriticRatingFresh' : 'mediaInfoCriticRatingRotten'}">
                    ${this.item.CriticRating}
                </div>` : ''}
                ${this.item.RunTimeTicks ? `<div class="endsAt mediaInfoItem" data-item-id="${this.item.Id}">${formatEndTime(this.item.RunTimeTicks, this.item.UserData.PlaybackPositionTicks)}</div>` : ''}
            </div>
        `;
    }

    public render(): void {
        this.addElementToContainer();
    }

    private getLocale(): string {
        return navigator.languages
            ? navigator.languages[0] // @ts-ignore for userLanguage (this adds support for IE) TODO: Move to interface
            : (navigator.language || navigator.userLanguage);
    }

    // Same as jellyfin-web's datetime.getDisplayDuration: rounded minutes, at least 1, hours without a day limit
    private formatRunTime(ticks: number): string {
        const totalMinutes: number = Math.round(ticks / 600_000_000) || 1;
        const hours: number = Math.floor(totalMinutes / 60);
        const hoursString: string = hours > 0 ? `${hours}h ` : '';
        return `${hoursString}${totalMinutes % 60}m`;
    }
}
