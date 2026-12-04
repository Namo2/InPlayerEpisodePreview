import { devices, type Locator, type Page } from '@playwright/test'
import { flatShowEpisode, versionMovie } from '../lib/media'
import { indexBaselineOffsets, isSelected, listEntries, ListView, openPreview } from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

// test.use in a describe can't take defaultBrowserType, it forces a new worker. All projects run Chromium anyway.
const { defaultBrowserType: _portrait, ...portrait } = devices['Pixel 7']
const { defaultBrowserType: _landscape, ...landscape } = devices['Pixel 7 landscape']

const popup = (page: Page): Locator => page.locator('#popupFocusContainer')
const scroller = (page: Page): Locator => page.locator('#popupContentContainer')
const entry = (page: Page, itemId: string): Locator => page.locator(`.previewItemEntry[data-id="${itemId}"]`)

async function boxOf(locator: Locator): Promise<{ x: number, y: number, width: number, height: number }> {
    const box = await locator.boundingBox()
    expect(box, 'bounding box').not.toBeNull()
    return box!
}

/** Opens the popup and waits for its open animation, it moves the popup. */
async function openSettledPreview(page: Page): Promise<void> {
    await openPreview(page)
    await popup(page).evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
}

/** Popup title and entry titles that the popup cuts off (ellipsis, line clamp). */
async function cutOffTitles(page: Page): Promise<string[]> {
    return popup(page).locator('h1.actionSheetTitle, .previewItemTitle .actionSheetItemText').evaluateAll(elements => elements
        .filter(e => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight)
        .map(e => e.textContent!.trim()))
}

/** Minimal list view: only the playing entry open, ▶ in every title row. Flat Show's season 2 has 4 episodes. */
async function expectMinimalList(page: Page): Promise<void> {
    await expect(listEntries(page)).toHaveCount(4)
    await expect(page.locator('#popupContentContainer .previewListItemContent:not(.hide)')).toHaveCount(1)
    await expect(page.locator('#popupContentContainer .previewPlayButton')).toHaveCount(4)
    await expect(page.locator('#popupContentContainer .previewListItem-sideBySide')).toHaveCount(0)
}

test.describe('phone portrait', () => {
    test.use({ ...portrait })

    /** Sheet over the full width at the bottom. The video stays visible above it. */
    async function expectBottomSheet(page: Page): Promise<void> {
        const { width, height } = page.viewportSize()!
        const box = await boxOf(popup(page))
        expect(Math.round(box.x), 'left edge').toBe(0)
        expect(Math.round(box.width), 'width').toBe(width)
        expect(Math.round(box.y + box.height), 'bottom edge').toBe(height)
        expect(box.height, 'height').toBeLessThanOrEqual(height * 0.8 + 1)
    }

    for (const view of ['Normal', 'Stacked', 'Minimal'] as const) {
        test(`${view}: sheet at the bottom, titles not cut off`, async ({ page, jf, pluginConfig }, testInfo) => {
            await pluginConfig.set({ ListView: ListView[view] })
            await page.goto('/web/')
            await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
            await openSettledPreview(page)

            await expectBottomSheet(page)
            expect(await cutOffTitles(page)).toEqual([])
            expect((await indexBaselineOffsets(page)).filter(offset => Math.abs(offset) >= 0.5), 'index numbers off the title line').toEqual([])
            await page.screenshot({ path: testInfo.outputPath(`portrait-${view.toLowerCase()}.png`), scale: 'css' })
        })
    }

    test('Normal: description below the image, ▶ on the thumbnail without hover, a tap starts the entry', async ({ page, jf }) => {
        const playing = await jf.itemId(flatShowEpisode(2, 2))
        const other = await jf.itemId(flatShowEpisode(2, 3))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openSettledPreview(page)

        const image = await boxOf(entry(page, other).locator('.previewItemImageCard'))
        const title = await boxOf(entry(page, other).locator('.previewItemTitle'))
        const description = await boxOf(entry(page, other).locator('.previewItemDescription'))
        expect(title.x, 'title right of the image').toBeGreaterThanOrEqual(image.x + image.width)
        expect(description.y, 'description below the image').toBeGreaterThanOrEqual(image.y + image.height)
        expect(description.width, 'description over the full width').toBeGreaterThan(image.width * 2)
        // jellyfin-web hides .listItem .endsAt below 50em
        await expect(entry(page, other).locator('.endsAt')).toBeVisible()

        // Touch screens have no hover. The start button shows without it.
        await expect(entry(page, other).locator('.previewCardOverlay')).toHaveCSS('opacity', '1')
        await expect(entry(page, other).locator('.previewStartButton')).toHaveCSS('opacity', '1')
        await expect(entry(page, playing).locator('.previewCardOverlay')).toBeHidden()

        await entry(page, other).locator('.previewStartButton').tap()
        await expect(page.locator('#previewPopup')).toHaveCount(0)
        await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(other)
    })

    test('Normal: "Show more" at the start of the line below a long description (mock)', async ({ page, jf }, testInfo) => {
        const playing = await jf.itemId(flatShowEpisode(2, 2))
        await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
            const response = await route.fetch()
            const body = await response.json()
            body.Items = body.Items.map((item: { Id: string }) => item.Id !== playing ? item : { ...item, Description: 'A long plot. '.repeat(40) })
            await route.fulfill({ response, json: body })
        })
        await page.goto('/web/')
        await jf.play(page, playing)
        await openSettledPreview(page)

        const more = entry(page, playing).locator('.previewItemReadMoreButton')
        const text = entry(page, playing).locator('.previewItemDescription')
        await expect(more).toBeVisible()
        const moreBox = await boxOf(more)
        const textBox = await boxOf(text)
        expect(Math.round(moreBox.x), 'left edge').toBe(Math.round(textBox.x))
        expect(moreBox.width, 'width').toBeLessThan(textBox.width / 2)
        await page.screenshot({ path: testInfo.outputPath('portrait-show-more.png'), scale: 'css' })

        await more.tap()
        await expect(more).toHaveText('Show less')
        expect((await boxOf(text)).height, 'opened description').toBeGreaterThan(textBox.height)
    })

    test('Minimal: a tap opens an entry', { tag: minimalView }, async ({ page, jf }) => {
        const other = await jf.itemId(flatShowEpisode(2, 3))
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
        await openSettledPreview(page)

        await entry(page, other).tap()
        await expect(isSelected(page, other)).toBeVisible()
    })

    test('"Use Minimal list view on mobile": Minimal, the open popup keeps it when the window leaves the phone size', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ ListView: ListView.Normal, MinimalListViewOnMobile: true })
        const other = await jf.itemId(flatShowEpisode(2, 3))
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
        await openSettledPreview(page)
        await expectMinimalList(page)

        // Small tablet turned to landscape: 600px high, no phone. Entries rendered as Minimal still open on a click.
        await page.setViewportSize({ width: 960, height: 600 })
        await entry(page, other).click()
        await expect(isSelected(page, other)).toBeVisible()
    })

    test('alternate versions: select inside the sheet', async ({ page, jf }, testInfo) => {
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(versionMovie))
        await openSettledPreview(page)

        await expectBottomSheet(page)
        const select = page.locator('#popupContentContainer .previewVersionSelect')
        await expect(select).toBeEnabled()
        const selectBox = await boxOf(select)
        const popupBox = await boxOf(popup(page))
        expect(selectBox.x + selectBox.width, 'select right edge').toBeLessThanOrEqual(popupBox.x + popupBox.width)
        await page.screenshot({ path: testInfo.outputPath('portrait-versions.png'), scale: 'css' })
    })
})

test.describe('phone landscape', () => {
    test.use({ ...landscape })

    /** Panel on the right. A list longer than the screen gets the full height. */
    async function expectSidePanel(page: Page): Promise<void> {
        const { width, height } = page.viewportSize()!
        const box = await boxOf(popup(page))
        expect(box.x, 'left edge, video visible left of it').toBeGreaterThanOrEqual(width * 0.4)
        expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(width)
        expect(box.y, 'top edge').toBeGreaterThanOrEqual(0)
        expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(height)
        const listOverflows = await scroller(page).evaluate(list => list.scrollHeight > list.clientHeight)
        if (listOverflows) expect(box.height, 'height').toBeGreaterThanOrEqual(height * 0.9)
    }

    for (const view of ['Normal', 'Stacked', 'Minimal'] as const) {
        test(`${view}: panel on the right, titles not cut off`, async ({ page, jf, pluginConfig }, testInfo) => {
            await pluginConfig.set({ ListView: ListView[view] })
            await page.goto('/web/')
            await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
            await openSettledPreview(page)

            await expectSidePanel(page)
            expect(await cutOffTitles(page)).toEqual([])
            expect((await indexBaselineOffsets(page)).filter(offset => Math.abs(offset) >= 0.5), 'index numbers off the title line').toEqual([])
            await page.screenshot({ path: testInfo.outputPath(`landscape-${view.toLowerCase()}.png`), scale: 'css' })
        })
    }

    test('"Use Minimal list view on mobile": Minimal', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ ListView: ListView.Stacked, MinimalListViewOnMobile: true })
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
        await openSettledPreview(page)
        await expectMinimalList(page)
    })

    test('alternate versions: select inside the panel', async ({ page, jf }, testInfo) => {
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(versionMovie))
        await openSettledPreview(page)

        await expectSidePanel(page)
        const select = page.locator('#popupContentContainer .previewVersionSelect')
        await expect(select).toBeEnabled()
        const selectBox = await boxOf(select)
        const popupBox = await boxOf(popup(page))
        expect(selectBox.x + selectBox.width, 'select right edge').toBeLessThanOrEqual(popupBox.x + popupBox.width)
        await page.screenshot({ path: testInfo.outputPath('landscape-versions.png'), scale: 'css' })
    })
})
