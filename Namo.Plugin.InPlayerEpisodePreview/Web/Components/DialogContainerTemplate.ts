import {BaseTemplate} from "./BaseTemplate";
import {actsOnFocusedElement, centerFocusIn, hasUsableFocusWithin, isTopDialog, isTvLayout, onBackCommand, onUnfocusedCommand, resetOsdIdle} from "../Services/JellyfinWeb";

export class DialogContainerTemplate extends BaseTemplate {
    dialogBackdropId = 'dialogBackdrop'
    dialogContainerId = 'dialogContainer'
    popupContentContainerId = 'popupContentContainer'
    popupFocusContainerId = 'popupFocusContainer'
    
    constructor(container: HTMLElement, positionAfterIndex: number) {
        super(container, positionAfterIndex);
        this.setElementId('previewPopup');
    }

    getTemplate(): string {
        return `
            <div id="${this.getElementId()}">
                <div id="${this.dialogBackdropId}" class="dialogBackdrop dialogBackdropOpened"></div>
                <div id="${this.dialogContainerId}" class="dialogContainer">
                    <div id="${this.popupFocusContainerId}" 
                        class="focuscontainer dialog actionsheet-not-fullscreen actionSheet centeredDialog opened previewPopup actionSheetContent" 
                        data-history="true" 
                        data-removeonclose="true">
                        <div id="${this.popupContentContainerId}" class="actionSheetScroller scrollY previewPopupScroller"/>
                    </div>
                </div>
            </div>
        `;
    }

    public render(focusContent: (content: HTMLElement, clicked?: Element) => void): void {
        const renderedElement: HTMLElement = this.addElementToContainer();
        this.closeOnOutsideClick(renderedElement);

        const dialog: HTMLElement = renderedElement.querySelector(`#${this.popupFocusContainerId}`);
        const content: HTMLElement = renderedElement.querySelector(`#${this.popupContentContainerId}`);
        onBackCommand(dialog, () => renderedElement.remove());

        let releaseFocus: (() => void) | undefined;
        if (isTvLayout()) {
            centerFocusIn(content);
            releaseFocus = this.holdFocus(dialog, (clicked?: Element) => focusContent(content, clicked));
        }
        this.whenRemoved(renderedElement, (): void => {
            releaseFocus?.();
            resetOsdIdle();
        });
        resetOsdIdle();
    }

    private closeOnOutsideClick(popup: HTMLElement): void {
        const dialogContainer: HTMLElement = popup.querySelector(`#${this.dialogContainerId}`);
        let pressedElement: EventTarget | null = null;
        dialogContainer.addEventListener('mousedown', (e: MouseEvent): void => {
            pressedElement = e.target;
        });
        dialogContainer.addEventListener('click', (e: MouseEvent): void => {
            if (e.target === dialogContainer && pressedElement === dialogContainer) popup.remove();
        });
    }

    // Without focus in the popup, input would act on the player behind it
    private holdFocus(dialog: HTMLElement, refocus: (clicked?: Element) => void): () => void {
        const opener = document.activeElement as HTMLElement | null;
        const onKeyDown = (e: KeyboardEvent): void => {
            if (!actsOnFocusedElement(e) || !isTopDialog(dialog) || hasUsableFocusWithin(dialog)) return;
            e.preventDefault();
            e.stopPropagation();
            refocus();
        };
        document.addEventListener('keydown', onKeyDown, true);
        onUnfocusedCommand(dialog, refocus);
        dialog.addEventListener('click', (e: MouseEvent): void => {
            if (!hasUsableFocusWithin(dialog)) refocus(e.target as Element);
        }, true);

        return (): void => {
            document.removeEventListener('keydown', onKeyDown, true);
            opener?.focus();
        };
    }

    private whenRemoved(popup: HTMLElement, callback: () => void): void {
        const observer = new MutationObserver((): void => {
            if (popup.isConnected) return;
            observer.disconnect();
            callback();
        });
        observer.observe(this.getContainer(), { childList: true });
    }
}