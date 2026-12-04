import { expect, type Locator, type Page } from '@playwright/test'
import { videoState } from './jellyfin'
import { markHeld } from './requests'

/** Login form of jellyfin-web, the page must show it. */
export async function logInThroughUi(page: Page, user: string, password: string): Promise<void> {
    const name = page.locator('#txtManualName')
    const manualButton = page.locator('.btnManual')
    // Hidden users get the manual form directly, visible users a user list with a "Manual Login" button.
    await expect(name.or(manualButton).first()).toBeVisible()
    if (!await name.isVisible()) await manualButton.click()
    await name.fill(user)
    await page.locator('#txtManualPassword').fill(password)
    await page.locator('.manualLoginForm [type="submit"]').click()
    await page.waitForURL(/\/home/)
}

/**
 * Loads the web client again, for settings changed after the first load (the frontend reads them once at startup).
 * Waits for the first load: jellyfin-web forgets the login when a new navigation aborts its System/Info call.
 */
export async function reloadWebClient(page: Page): Promise<void> {
    await page.waitForLoadState('networkidle')
    await page.goto('/web/')
}

/** Runs if parsed as HTML: src=x fails to load, so onerror fires. */
export const scriptName = '<img src=x onerror=window.__xss=1> Name'

/** Negative check: the broken image's error event needs a moment. */
export async function expectNoScriptRan(page: Page, where: string): Promise<void> {
    await page.waitForTimeout(1000)
    expect(await page.evaluate(() => (window as any).__xss), `script ran: ${where}`).toBeUndefined()
}

// The OSD hides after a few seconds without mouse movement.
export async function showOsd(page: Page): Promise<void> {
    await page.mouse.move(600, 300)
    await page.mouse.move(620, 320)
}

/** Clicks the plugin's OSD button and returns the popup. */
export async function openPreview(page: Page): Promise<Locator> {
    const button = page.locator('[data-type="video-osd"]:not(.hide) #popupPreviewButton')
    await showOsd(page)
    await expect(button).toBeVisible()
    await showOsd(page)
    await button.click()
    // #previewPopup is a zero-size wrapper, Playwright counts it as hidden. The dialog inside is what shows.
    const popup = page.locator('#popupFocusContainer')
    await expect(popup).toBeVisible()
    return popup
}

/**
 * Opens the popup like a remote in the TV layout (tag @tv): the plugin's OSD button gets the focus, then Enter. No mouse moves.
 * Arrow keys reach the button too, the focus call stands in for them.
 */
export async function openPreviewWithRemote(page: Page): Promise<Locator> {
    const button = page.locator('[data-type="video-osd"]:not(.hide) #popupPreviewButton')
    // A navigation key shows the OSD in the TV layout. ArrowDown neither seeks nor pauses.
    await page.keyboard.press('ArrowDown')
    await expect(button).toBeVisible()
    await button.focus()
    await page.keyboard.press('Enter')
    const popup = page.locator('#popupFocusContainer')
    await expect(popup).toBeVisible()
    return popup
}

/** Bottom bar of the video OSD. jellyfin-web adds videoOsdBottom-hidden when it hides the OSD. */
export const osdBottom = (page: Page): Locator => page.locator('[data-type="video-osd"]:not(.hide) .videoOsdBottom')

/** For items the plugin must skip. Call once the plugin got its answer for the item's type. */
export async function expectNoPreviewButton(page: Page): Promise<void> {
    await showOsd(page)
    await expect(page.locator('[data-type="video-osd"]:not(.hide) .btnUserRating')).toBeAttached()
    // Negative check: the button would come right after the type answer. Give it a moment to show up.
    await page.waitForTimeout(1000)
    await expect(page.locator('#popupPreviewButton')).toHaveCount(0)
}

/**
 * Opens an item's details page, for starting playback with jellyfin-web's own buttons.
 */
export async function openDetails(page: Page, itemId: string): Promise<void> {
    // The load event of /web/ comes before jellyfin-web's start redirect to home. That redirect replaces a route set in between.
    if (/\/web\/$/.test(page.url())) await page.waitForURL(/\/web\/#\/./)
    await page.goto(`/web/#/details?id=${itemId}`)
    await expect(page.locator('.btnPlay:visible').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
}

/** For playback started with jellyfin-web's own buttons. jf.play() waits by itself. */
export async function expectPlaying(page: Page): Promise<void> {
    await page.waitForURL(/\/video/)
    await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
}

/** Values of the plugin setting ListView. Normal is the default. */
export const ListView = { Normal: 0, Stacked: 1, Minimal: 2 } as const

export const popupTitle = (page: Page): Locator => page.locator('#previewPopup .previewPopupTitle h1')

/** Entries of the group list (title click). Click these, not the text span inside. */
export const groupEntries = (page: Page): Locator => page.locator('#popupContentContainer .previewListItem')

export const listEntries = (page: Page): Locator => page.locator('#popupContentContainer .previewItemEntry')

export const isSelected = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"] .previewListItemContent.selectedListItem`)

/** Title button of an entry. Gets the focus in the TV layout. */
export const entryTitle = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"] .previewItemTitle`)

/** ▶ in the entry's title row. Disabled on the playing entry. */
export const playButton = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"] .previewPlayButton`)

/** Entries highlighted as playing. */
export const playingEntries = (page: Page): Locator => page.locator('#popupContentContainer .previewItemEntry.previewItemEntry-playing')

export const progressBar = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"] .itemProgressBarForeground`)

export const description = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"] .previewItemDescription`)

export const thumbnail = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"] .previewItemImage`)

/** Per entry with an index number: its baseline minus the baseline of the title's first line, in px. 0: same line. */
export async function indexBaselineOffsets(page: Page): Promise<number[]> {
    return page.locator('#popupContentContainer .previewItemContainer > .previewItemTitle:not(.previewItemTitle-noIndex)').evaluateAll(titles => {
        const context = document.createElement('canvas').getContext('2d')!
        // A text's range rect: the font's ascent above the baseline, its descent below
        const firstBaseline = (element: Element): number => {
            const range = document.createRange()
            range.selectNodeContents(element)
            const style = getComputedStyle(element)
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
            return range.getClientRects()[0].bottom - context.measureText('0').fontBoundingBoxDescent
        }
        return titles.map(title => firstBaseline(title.querySelector(':scope > span')!) - firstBaseline(title.querySelector('.actionSheetItemText')!))
    })
}

export const titleCount = (page: Page): Locator =>
    page.locator('#popupFocusContainer .previewPopupTitle .previewGroupWatchedCountText')

/** Played items of a count in Count mode ("<played>/<total> watched"). */
export async function playedCount(count: Locator, total: number): Promise<number> {
    // ",,," until the count loaded.
    await expect(count).toHaveText(new RegExp(`^\\d+/${total} watched$`))
    return parseInt(await count.innerText())
}

/** Ids of the entries in the popup list, items or groups, in display order. */
export async function listedIds(page: Page): Promise<string[]> {
    const entries = listEntries(page)
    await expect(entries.first()).toBeAttached()
    return entries.evaluateAll(elements => elements.map(e => (e as HTMLElement).dataset.id!))
}

/** Scrolls the popup list to its end or start. The list loads more pages within 200 px of either end. */
export async function scrollList(page: Page, to: 'end' | 'start'): Promise<void> {
    await page.locator('#popupContentContainer').evaluate((list, to) => {
        list.scrollTop = to === 'end' ? list.scrollHeight : 0
    }, to)
}

export interface ServerMessage {
    MessageType: string
    Data?: any
}

/** Collects the messages the server sends over the page's websocket. Call before page.goto: only sockets opened afterwards count. */
export function serverMessages(page: Page): ServerMessage[] {
    const messages: ServerMessage[] = []
    page.on('websocket', socket => socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') messages.push(JSON.parse(payload))
    }))
    return messages
}

/** Holds matching requests until the returned function gets called. */
export async function holdRequests(page: Page, url: RegExp | ((url: URL) => boolean)): Promise<() => void> {
    let release = (): void => {}
    const released = new Promise<void>(resolve => { release = resolve })
    await page.route(url, async route => {
        markHeld(route.request())
        await released
        await route.continue()
    })
    return release
}

/** Answers matching requests with 500 until the returned function gets called. */
export async function failRequests(page: Page, url: RegExp | ((url: URL) => boolean)): Promise<() => void> {
    let failing = true
    await page.route(url, async route => {
        if (failing) await route.fulfill({ status: 500, body: 'e2e: failed on purpose' })
        else await route.continue()
    })
    return () => { failing = false }
}

/** Time for a late answer to reach the plugin. The page fixture fails the test if the plugin logs an error then. */
export const letLateAnswerArrive = (page: Page): Promise<void> => page.waitForTimeout(1500)
