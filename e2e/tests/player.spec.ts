import { type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { longShowEpisode, testShowEpisode, versionMovie } from '../lib/media'
import { isSelected, listEntries, openPreview, playButton, popupTitle, scrollList } from '../lib/player'
import { expect, test } from '../lib/test'

const waysOut: Record<string, (page: Page, jf: Jellyfin) => Promise<unknown>> = {
    'stopping playback': (page, jf) => jf.command(page, 'Stop'),
    'the back button': page => page.goBack(),
}

for (const [way, leave] of Object.entries(waysOut)) {
    test(`left the player by ${way}: popup gone, next playback gets one working button`, async ({ page, jf }) => {
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(testShowEpisode(1, 3)))
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 1')

        await leave(page, jf)
        await page.waitForURL(url => !url.href.includes('/video'))
        await expect(page.locator('#previewPopup')).toHaveCount(0)
        await expect(page.locator('#popupPreviewButton')).toHaveCount(0)

        const second = await jf.itemId(testShowEpisode(2, 2))
        await jf.play(page, second)
        await openPreview(page)
        await expect(page.locator('#popupPreviewButton')).toHaveCount(1)
        // Not the cached groups of the first playback.
        await expect(popupTitle(page)).toHaveText('Season 2')
        await expect(isSelected(page, second)).toBeAttached()
    })
}

test('next queue entry: popup selects it, play buttons follow', async ({ page, jf }) => {
    await page.goto('/web/')
    const first = await jf.itemId(testShowEpisode(1, 2))
    const next = await jf.itemId(testShowEpisode(1, 3))
    // A single episode id expands to the rest of the series.
    await jf.play(page, first)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(next)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, next)).toBeAttached()
    await expect(isSelected(page, first)).toHaveCount(0)
    await expect(playButton(page, next)).toBeDisabled()
    await expect(playButton(page, first)).toBeEnabled()
})

test('starting an entry closes the popup, reopening selects the new entry', async ({ page, jf }) => {
    await page.goto('/web/')
    const first = await jf.itemId(testShowEpisode(1, 2))
    const next = await jf.itemId(testShowEpisode(1, 3))
    await jf.play(page, first)
    await openPreview(page)

    await playButton(page, next).click()
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(next)

    await openPreview(page)
    await expect(isSelected(page, next)).toBeAttached()
    await expect(isSelected(page, first)).toHaveCount(0)
    await expect(playButton(page, next)).toBeDisabled()
    await expect(playButton(page, first)).toBeEnabled()
})

test('popup kept open (AutoClosePreview off): play buttons follow the playing entry', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ AutoClosePreview: false })
    await page.goto('/web/')
    const first = await jf.itemId(testShowEpisode(1, 2))
    const next = await jf.itemId(testShowEpisode(1, 3))
    await jf.play(page, first)
    await openPreview(page)
    await expect(playButton(page, first)).toBeDisabled()
    await expect(playButton(page, next)).toBeEnabled()

    await playButton(page, next).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(next)

    await expect(page.locator('#popupFocusContainer')).toBeVisible()
    await expect(playButton(page, next)).toBeDisabled()
    await expect(playButton(page, first)).toBeEnabled()
})

/** Holds matching requests until the returned function gets called. */
async function holdRequests(page: Page, url: RegExp): Promise<() => void> {
    let release = (): void => {}
    const released = new Promise<void>(resolve => { release = resolve })
    await page.route(url, async route => {
        await released
        await route.continue()
    })
    return release
}

// Time for the late answer to reach the plugin. The page fixture fails the test if the plugin logs an error then.
const letLateAnswerArrive = (page: Page): Promise<void> => page.waitForTimeout(1500)

test('popup closed while the next page loads: late page dropped, next popup works', async ({ page, jf }) => {
    const nextPage = /\/Groups\/[^/]+\/Items\?.*startIndex=20/
    const release = await holdRequests(page, nextPage)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(1)))
    await openPreview(page)
    await expect(listEntries(page)).toHaveCount(20)

    const requested = page.waitForRequest(nextPage)
    await scrollList(page, 'end')
    await requested
    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    release()
    await letLateAnswerArrive(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
})

test('popup closed while it loads: nothing stays, next popup works', async ({ page, jf }) => {
    const release = await holdRequests(page, /\/PreviewData/)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(1)))
    await openPreview(page)

    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    release()
    await letLateAnswerArrive(page)
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
})

test('popup closed while the versions load: late answer dropped, next popup works', async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    const versions = /\/Items\/[^/]+\/Versions/
    const release = await holdRequests(page, versions)
    await page.goto('/web/')
    const requested = page.waitForRequest(versions)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)
    await requested

    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    release()
    await letLateAnswerArrive(page)

    await openPreview(page)
    await expect(page.locator(`#versionRow-${movie} select`)).toBeEnabled()
})
