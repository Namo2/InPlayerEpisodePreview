import {BaseTemplate} from "./BaseTemplate";
import {ProgramDataStore} from "../Services/ProgramDataStore";
import {ItemType} from "../Models/ItemType";
import {Group} from "../Models/PreviewData/Group";
import {renderWatchedCountInto} from "../Services/DataFetcher";

export class PopupTitleTemplate extends BaseTemplate {
    constructor(container: HTMLElement, positionAfterIndex: number, private programDataStore: ProgramDataStore) {
        super(container, positionAfterIndex)
        this.setElementId('popupTitleContainer')
    }

    getTemplate(): string {
        return `
            <div id="${this.getElementId()}" class="listItem previewPopupTitle">
                <button id="popupTitleSwitchIcon" is="paper-icon-button-light" type="button" class="paper-icon-button-light previewPopupTitleSwitchButton ${this.programDataStore.groups.length > 1 ? '' : 'hide'}" title="Switch group">
                    <span class="material-icons keyboard_backspace" aria-hidden="true"></span>
                </button>
                <h1 class="actionSheetTitle"></h1>
                ${this.programDataStore.pluginSettings.ShowWatchedCount ? '<div class="previewGroupWatchedCount"></div>' : ''}
            </div>
        `
    }

    public render(clickHandler: Function) {
        const renderedElement = this.addElementToContainer()
        renderedElement.addEventListener('click', (e) => clickHandler(e))
    }

    public setText(text: string) {
        const title = this.getElement().querySelector('h1')
        title.innerText = text
        title.title = text
    }

    public setSwitchable(switchable: boolean) {
        this.getElement().querySelector<HTMLElement>('#popupTitleSwitchIcon')?.classList.toggle('hide', !switchable)
    }

    public setWatchedCount(group: Group) {
        const watchedCountElement = this.getElement().querySelector<HTMLElement>('.previewGroupWatchedCount')
        if (watchedCountElement) renderWatchedCountInto(this.programDataStore, watchedCountElement, group)
    }
    
    public setVisible(isVisible: boolean) {
        const renderedElement = this.getElement()
        if (isVisible) {
            renderedElement.classList.remove('hide');
            return
        }
        
        renderedElement.classList.add('hide');
    }
}
