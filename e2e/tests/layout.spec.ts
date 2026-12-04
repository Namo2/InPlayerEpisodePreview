import { flatShowEpisode, longShowEpisode } from '../lib/media'
import { indexBaselineOffsets, isSelected, letLateAnswerArrive, listEntries, ListView, openPreview, playingEntries, scrollList } from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

const expanded = '#popupContentContainer .previewListItemContent:not(.hide)'
const collapsed = '#popupContentContainer .previewListItemContent.hide'
const sideBySide = '#popupContentContainer .previewListItem-sideBySide'
const titleInColumn = '#popupContentContainer .previewItemDescriptionColumn .previewItemTitle'
const anyPlayButton = '#popupContentContainer .previewPlayButton'

test('Minimal: only the clicked entry is open, title above the image', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ListView: ListView.Minimal })
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(isSelected(page, playing)).toBeAttached()
    await expect(page.locator(expanded)).toHaveCount(1)
    await expect(page.locator(collapsed)).toHaveCount(3)
    await expect(page.locator(sideBySide)).toHaveCount(0)
    await expect(page.locator(titleInColumn)).toHaveCount(0)
    await expect(page.locator(anyPlayButton)).toHaveCount(4)
    expect((await indexBaselineOffsets(page)).filter(offset => Math.abs(offset) >= 0.5), 'index numbers off the title line').toEqual([])

    await page.locator(`.previewItemEntry[data-id="${other}"]`).click()
    await expect(isSelected(page, other)).toBeAttached()
    await expect(isSelected(page, playing)).toHaveCount(0)
    await expect(page.locator(expanded)).toHaveCount(1)
    // Collapsed, the playing entry keeps its highlight
    await expect(playingEntries(page)).toHaveAttribute('data-id', playing)
})

test('Minimal: the favorite button keeps a closed entry closed', { tag: minimalView }, async ({ page, jf }) => {
    test.fail(true, 'Comes with PR #101 (gamepad and TV navigation)')
    const other = await jf.itemId(flatShowEpisode(2, 3))
    const favorite = `/UserFavoriteItems/${other}?userId=${jf.provision.userId}`
    await jf.api('DELETE', favorite)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
    await openPreview(page)

    try {
        await page.locator(`.previewItemEntry[data-id="${other}"] .previewFavoriteButton`).click()
        await expect.poll(async () => (await jf.userData(other)).IsFavorite, { message: 'favorite on the server' }).toBe(true)
        await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewListItemContent`)).toBeHidden()
    } finally {
        await jf.api('DELETE', favorite)
    }
})

test('Normal (default): all open, title beside the image, playing entry selected', async ({ page, jf }, testInfo) => {
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(page.locator(expanded)).toHaveCount(4)
    await expect(page.locator(collapsed)).toHaveCount(0)
    await expect(page.locator(sideBySide)).toHaveCount(4)
    await expect(page.locator(titleInColumn)).toHaveCount(4)
    await expect(isSelected(page, playing)).toBeAttached()
    await expect(playingEntries(page)).toHaveAttribute('data-id', playing)
    await expect(playingEntries(page)).toHaveCSS('background-color', /^rgba\(\d+, \d+, \d+, 0\.12\)$/)
    expect((await indexBaselineOffsets(page)).filter(offset => Math.abs(offset) >= 0.5), 'index numbers off the title line').toEqual([])
    await page.screenshot({ path: testInfo.outputPath('side-by-side.png') })

    // Nothing left to toggle. A click must not move the selection or collapse anything.
    await page.locator(`.previewItemEntry[data-id="${other}"] .previewItemDescription`).click({ position: { x: 1, y: 1 } })
    await page.locator(`.previewItemEntry[data-id="${other}"] .previewItemContainer`).click()
    await expect(isSelected(page, playing)).toBeAttached()
    await expect(isSelected(page, other)).toHaveCount(0)
    await expect(page.locator(expanded)).toHaveCount(4)
})

test('"Use Minimal list view on mobile": a desktop window keeps its list view', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ MinimalListViewOnMobile: true })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
    await openPreview(page)

    await expect(page.locator(expanded)).toHaveCount(4)
    await expect(page.locator(sideBySide)).toHaveCount(4)
    await expect(page.locator(anyPlayButton)).toHaveCount(0)
})

test('Stacked: all open, title above the image', async ({ page, jf, pluginConfig }, testInfo) => {
    await pluginConfig.set({ ListView: ListView.Stacked })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
    await openPreview(page)

    await expect(page.locator(expanded)).toHaveCount(4)
    await expect(page.locator(sideBySide)).toHaveCount(0)
    await expect(page.locator(titleInColumn)).toHaveCount(0)
    expect((await indexBaselineOffsets(page)).filter(offset => Math.abs(offset) >= 0.5), 'index numbers off the title line').toEqual([])
    await page.screenshot({ path: testInfo.outputPath('stacked.png') })
})

test('Normal: no play button in the title row, the thumbnail overlay starts an entry', async ({ page, jf }) => {
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(page.locator(anyPlayButton)).toHaveCount(0)
    await expect(page.locator(`.previewItemEntry[data-id="${playing}"] .previewCardOverlay`)).toBeHidden()

    // The overlay lies on top of the thumbnail.
    await page.locator(`.previewItemEntry[data-id="${other}"] .previewCardOverlay`).hover()
    await page.locator(`.previewItemEntry[data-id="${other}"] .previewStartButton`).click()
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(other)
})

test('Normal: long season still loads the next page on scroll', async ({ page, jf }) => {
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(1)))
    await openPreview(page)

    await expect(listEntries(page)).toHaveCount(20)
    await scrollList(page, 'end')
    await expect(listEntries(page)).toHaveCount(25)
    await expect(page.locator(collapsed)).toHaveCount(0)
})

// Episode 21: the first window holds 11–25, the earlier page loads right after the open. The list corrects scrollTop for it.
// Browser scroll anchoring corrected it a second time: the list ended at its bottom, episode 21 above the view.
// Episode 25 can't show this, the list stops at its bottom anyway.
for (const view of ['Normal', 'Stacked'] as const) {
    test(`${view}: playing entry in the middle of a long season stays in view after the earlier page loads`, async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ ListView: ListView[view] })
        const playing = await jf.itemId(longShowEpisode(21))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)

        await expect(listEntries(page)).toHaveCount(25)
        // The correction comes right after the last prepended entry
        await letLateAnswerArrive(page)
        await expect(isSelected(page, playing)).toBeInViewport()
    })
}

test('Normal, popup kept open: the start overlay follows the playing entry', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ AutoClosePreview: false })
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    await expect(page.locator(`.previewItemEntry[data-id="${playing}"] .previewCardOverlay`)).toHaveClass(/\bhide\b/)
    await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewCardOverlay`)).not.toHaveClass(/\bhide\b/)

    await page.locator(`.previewItemEntry[data-id="${other}"] .previewCardOverlay`).hover()
    await page.locator(`.previewItemEntry[data-id="${other}"] .previewStartButton`).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(other)

    await expect(page.locator('#popupFocusContainer')).toBeVisible()
    await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewCardOverlay`)).toHaveClass(/\bhide\b/)
    await expect(page.locator(`.previewItemEntry[data-id="${playing}"] .previewCardOverlay`)).not.toHaveClass(/\bhide\b/)
    await expect(playingEntries(page)).toHaveAttribute('data-id', other)
})

test('Normal: "Show more" on a long description, the entry stays open (mock)', async ({ page, jf }) => {
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const entry = await jf.itemId(flatShowEpisode(2, 3))
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string }) => item.Id !== entry ? item : { ...item, Description: 'A long plot. '.repeat(80) })
        await route.fulfill({ response, json: body })
    })
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    const more = page.locator(`.previewItemEntry[data-id="${entry}"] .previewItemReadMoreButton`)
    const text = page.locator(`.previewItemEntry[data-id="${entry}"] .previewItemDescription`)
    await expect(more).toHaveText('Show more')
    await expect(more).toBeVisible()
    await more.click()
    await expect(more).toHaveText('Show less')
    await expect(text).toHaveClass(/\bexpanded\b/)
    await expect(page.locator(expanded)).toHaveCount(4)

    await more.click()
    await expect(more).toHaveText('Show more')
    await expect(text).not.toHaveClass(/\bexpanded\b/)
})
