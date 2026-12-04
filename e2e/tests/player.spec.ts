import { type Page } from '@playwright/test'
import { type Jellyfin, videoState } from '../lib/jellyfin'
import { longShowEpisode, sharedMovie, testShowEpisode, versionMovie } from '../lib/media'
import {
    entryTitle, holdRequests, isSelected, letLateAnswerArrive, listEntries, openPreview, osdBottom, playButton, popupTitle, progressBar, scrollList,
    showOsd,
} from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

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

test('next queue entry: popup selects it, play buttons follow', { tag: minimalView }, async ({ page, jf }) => {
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

test('starting an entry closes the popup, reopening selects the new entry', { tag: minimalView }, async ({ page, jf }) => {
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

test('popup kept open (AutoClosePreview off): play buttons follow the playing entry', { tag: minimalView }, async ({ page, jf, pluginConfig }) => {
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

test('popup kept open (AutoClosePreview off): ▶ on a collapsed entry selects and expands it', { tag: minimalView }, async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ AutoClosePreview: false })
    await page.goto('/web/')
    const first = await jf.itemId(testShowEpisode(1, 2))
    const next = await jf.itemId(testShowEpisode(1, 3))
    await jf.play(page, first)
    await openPreview(page)
    await expect(isSelected(page, first)).toBeAttached()
    await expect(page.locator(`.previewItemEntry[data-id="${next}"] .previewListItemContent`)).toBeHidden()

    await playButton(page, next).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(next)
    await expect(playButton(page, next)).toBeDisabled()

    await expect(isSelected(page, next)).toBeAttached()
    await expect(page.locator(`.previewItemEntry[data-id="${next}"] .previewListItemContent`)).toBeVisible()
    await expect(isSelected(page, first)).toHaveCount(0)
    await expect(page.locator(`.previewItemEntry[data-id="${first}"] .previewListItemContent`)).toBeHidden()
})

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
    await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)).toBeEnabled()
})

/** Lets the video reach its end on its own. */
async function playToTheEnd(page: Page, jf: Jellyfin): Promise<void> {
    await jf.seek(page, 58)
    await jf.command(page, 'Unpause')
}

test('natural end: the next entry plays and is selected, the previous one counts as played without a bar', async ({ page, jf }) => {
    const first = await jf.itemId(longShowEpisode(24))
    const next = await jf.itemId(longShowEpisode(25))
    await jf.setPlayed(first, false)
    await jf.setPlayed(next, false)
    await page.goto('/web/')
    await jf.play(page, first)
    await playToTheEnd(page, jf)
    await expect.poll(() => jf.nowPlaying(page), { message: 'next entry', timeout: 30_000 }).toBe(next)

    await openPreview(page)
    await expect(isSelected(page, next)).toBeAttached()
    await expect.poll(async () => (await jf.userData(first)).Played, { message: 'played on the server' }).toBe(true)
    await expect(page.locator(`.previewItemEntry[data-id="${first}"] .previewPlayStateButton`)).toHaveAttribute('data-played', 'true')
    await expect(progressBar(page, first)).toHaveCount(0)
})

test('last entry ends: player left, popup and button gone', async ({ page, jf }) => {
    await page.goto('/web/')
    // A movie alone is a queue of one.
    await jf.play(page, await jf.itemId(sharedMovie('Two')))
    await openPreview(page)
    await playToTheEnd(page, jf)

    await page.waitForURL(url => !url.href.includes('/video'), { timeout: 30_000 })
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect(page.locator('#popupPreviewButton')).toHaveCount(0)
})

test('second PlayNow of another show while playing: one button, the popup shows the new show', async ({ page, jf }) => {
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await expect(listEntries(page)).toHaveCount(9)
    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    const other = await jf.itemId(longShowEpisode(3))
    await jf.play(page, other)
    await showOsd(page)
    await expect(page.locator('#popupPreviewButton')).toHaveCount(1)
    await openPreview(page)
    await expect(isSelected(page, other)).toBeAttached()
    // Long Show's first window: 20 entries. Test Show's season has 9.
    await expect(listEntries(page)).toHaveCount(20)
})

const barWidth = async (page: Page, itemId: string): Promise<number> =>
    parseFloat((await progressBar(page, itemId).getAttribute('style'))!.match(/width:\s*([\d.]+)/)![1])

/**
 * Plays A to about 30 s, with MinResumeDurationSeconds 0: the clips are shorter than the default, a stop would mark A played.
 * jellyfin-web reports its last known position on stop. A seek while paused doesn't update that, so A plays for a moment.
 */
async function withAAtHalf(page: Page, jf: Jellyfin, a: string, b: string, run: () => Promise<void>): Promise<void> {
    const serverConfig = await jf.api<Record<string, unknown>>('GET', '/System/Configuration')
    await jf.api('POST', '/System/Configuration', { ...serverConfig, MinResumeDurationSeconds: 0 })
    try {
        await jf.setPlayed(a, false)
        await jf.setPlayed(b, false)
        await page.goto('/web/')
        await jf.play(page, a)
        await jf.seek(page, 30)
        await jf.command(page, 'Unpause')
        await expect.poll(async () => (await videoState(page)).time, { message: 'A plays past 31 s' }).toBeGreaterThan(31)
        await run()
    } finally {
        await jf.api('POST', '/System/Configuration', serverConfig)
        await jf.setPosition(a, 0)
    }
}

test('popup kept open, A at 30 s, ▶ B: A keeps its bar, B gets its own', { tag: minimalView }, async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ AutoClosePreview: false })
    const a = await jf.itemId(longShowEpisode(18))
    const b = await jf.itemId(longShowEpisode(19))
    await withAAtHalf(page, jf, a, b, async () => {
        await openPreview(page)
        await playButton(page, b).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'B playing' }).toBe(b)
        await expect.poll(async () => (await videoState(page)).time, { message: 'B plays past 3 s' }).toBeGreaterThan(3)

        await expect(progressBar(page, b)).toBeAttached()
        expect(await barWidth(page, b)).toBeLessThan(30)
        const aWidth = await barWidth(page, a)
        expect(aWidth).toBeGreaterThanOrEqual(50)
        expect(aWidth).toBeLessThan(65)
    })
})

test('A at 30 s, ▶ B, reopen: A shows its bar, ▶ A resumes there', { tag: minimalView }, async ({ page, jf }) => {
    const a = await jf.itemId(longShowEpisode(23))
    const b = await jf.itemId(longShowEpisode(19))
    await withAAtHalf(page, jf, a, b, async () => {
        await openPreview(page)
        await playButton(page, b).click()
        await expect(page.locator('#previewPopup')).toHaveCount(0)
        await expect.poll(() => jf.nowPlaying(page), { message: 'B playing' }).toBe(b)

        await openPreview(page)
        const aWidth = await barWidth(page, a)
        expect(aWidth).toBeGreaterThanOrEqual(50)
        expect(aWidth).toBeLessThan(65)

        await playButton(page, a).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'A again' }).toBe(a)
        await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(30)
        expect((await videoState(page)).time).toBeLessThan(45)
    })
})

const prTvNavigation = 'Comes with PR #101 (gamepad and TV navigation)'

test('a click inside the popup that hits no control keeps it open', async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 2)))
    const popup = await openPreview(page)
    await expect(listEntries(page)).not.toHaveCount(0)

    // Top padding of the popup, above its title
    await popup.click({ position: { x: 20, y: 3 } })
    await expect(popup).toBeVisible()
})

test('pressed inside the popup, released outside: the popup stays open', async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    await page.goto('/web/')
    const playing = await jf.itemId(testShowEpisode(1, 2))
    await jf.play(page, playing)
    const popup = await openPreview(page)
    const title = (await entryTitle(page, playing).boundingBox())!

    await page.mouse.move(title.x + title.width / 2, title.y + title.height / 2)
    await page.mouse.down()
    await page.mouse.move(10, 10, { steps: 5 })
    await page.mouse.up()
    await expect(popup).toBeVisible()
})

// Like jellyfin-web's own popups: Escape is the back button only in the TV layout (tv.spec.ts).
test('Escape keeps the popup open outside the TV layout', async ({ page, jf }) => {
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 2)))
    const popup = await openPreview(page)

    await page.keyboard.press('Escape')
    // Negative check: a close or a back would come right away.
    await page.waitForTimeout(1000)
    await expect(popup).toBeVisible()
    expect(page.url(), 'still in the player').toMatch(/\/video/)
})

test('the OSD stays while the popup is open, hides again once it closed', async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 2)))
    await openPreview(page)
    // The OSD hides 3 s after the last key or click, unless a dialog is open at that input. The click's pointerup came before the popup.
    await page.waitForTimeout(4000)
    await expect(osdBottom(page)).not.toHaveClass(/videoOsdBottom-hidden/)

    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect(osdBottom(page)).toHaveClass(/videoOsdBottom-hidden/, { timeout: 8000 })
})
