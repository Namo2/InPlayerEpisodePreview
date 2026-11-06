import { flatShowEpisode, longShowEpisode, testShowEpisode } from '../lib/media'
import { groupEntries, isSelected, listedIds, listEntries, openPreview, popupTitle, reloadWebClient, scrollList } from '../lib/player'
import { expect, test } from '../lib/test'

test.beforeEach(async ({ page }) => {
    await page.goto('/web/')
})

test('OSD button opens the current season, playing episode selected', async ({ page, jf }, testInfo) => {
    const playing = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, playing)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, playing)).toBeAttached()
    // Order is covered by the specials test below.
    expect((await jf.names(await listedIds(page))).sort()).toEqual([
        'Episode 0x01', 'Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 1x04',
        'Episode 1x05', 'Episode 1x06', 'Episode 1x07', 'Episode 1x08',
    ])

    await page.screenshot({ path: testInfo.outputPath('season-1.png') })
})

test('title click lists the seasons, picking one shows its episodes', async ({ page, jf }, testInfo) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)

    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Specials', 'Season 1', 'Season 2'])
    await page.screenshot({ path: testInfo.outputPath('seasons.png') })

    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
    expect((await jf.names(await listedIds(page))).sort()).toEqual([
        'Episode 0x02', 'Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04', 'Episode 2x05',
    ])
    await page.screenshot({ path: testInfo.outputPath('season-2.png') })
})

// Seasons without a folder have no path, so LocationType is Virtual. They are real. Only IsVirtualItem tells them from placeholders.
// A filter on LocationType would hide the playing season: popup without an active group.
test('show without season folders: playing season lists, all seasons switchable', async ({ page, jf }) => {
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    await jf.play(page, playing)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(isSelected(page, playing)).toBeAttached()
    expect(await jf.names(await listedIds(page))).toEqual(['Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04'])

    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Season 1', 'Season 2'])
    await groupEntries(page).filter({ hasText: 'Season 1' }).click()
    await expect(popupTitle(page)).toHaveText('Season 1')
    expect(await jf.names(await listedIds(page))).toEqual(['Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 1x04'])
})

test('season picked from the group list: the playing entry is in view', async ({ page, jf }) => {
    test.fail(true, 'Known bug: picking a group from the group list never scrolls to the playing entry.')
    const playing = await jf.itemId(longShowEpisode(25))
    await jf.play(page, playing)
    await openPreview(page)
    const entry = page.locator(`#item-${playing}`)
    await expect(entry).toBeInViewport()

    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Season 1' }).click()
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, playing)).toBeAttached()
    await expect(entry).toBeInViewport()
})

test('play button on an entry plays it in the same session', async ({ page, jf }) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    const next = await jf.itemId(testShowEpisode(1, 5))
    await openPreview(page)

    // ▶ in the entry's title row. The play overlay on the thumbnail only shows on real hover.
    await page.locator(`#playButton-${next}`).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(next)
})

// Page size 10. The first window spans the active page plus one page on each side.
test('long season: first window from the start, next page on scroll down', async ({ page, jf }) => {
    const first = await jf.itemId(longShowEpisode(1))
    await jf.play(page, first)
    await openPreview(page)

    await expect(listEntries(page)).toHaveCount(20)
    await scrollList(page, 'end')
    await expect(listEntries(page)).toHaveCount(25)
    expect(await jf.names(await listedIds(page))).toEqual(
        Array.from({ length: 25 }, (_, i) => `Episode 1x${String(i + 1).padStart(2, '0')}`))
})

test('long season: window around the end, earlier page loads, playing episode stays in view', async ({ page, jf }) => {
    const last = await jf.itemId(longShowEpisode(25))
    await jf.play(page, last)
    await openPreview(page)

    // The first window holds 11–25. The scroll check runs once before the list scrolls to the playing entry,
    // sees the list at its top and loads 1–10 right away.
    await expect(listEntries(page)).toHaveCount(25)
    await expect(isSelected(page, last)).toBeInViewport()
    expect(await jf.names(await listedIds(page))).toEqual(
        Array.from({ length: 25 }, (_, i) => `Episode 1x${String(i + 1).padStart(2, '0')}`))
})

const seasonOneInAiredOrder = [
    'Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 0x01', 'Episode 1x04',
    'Episode 1x05', 'Episode 1x06', 'Episode 1x07', 'Episode 1x08',
]

test('specials sit where they air (airsbefore), like in Jellyfin', async ({ page, jf }, testInfo) => {
    const playing = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, playing)
    await openPreview(page)
    expect(await jf.names(await listedIds(page))).toEqual(seasonOneInAiredOrder)
    await expect(isSelected(page, playing)).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('season-1-special.png') })

    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
    expect(await jf.names(await listedIds(page))).toEqual([
        'Episode 0x02', 'Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04', 'Episode 2x05',
    ])
})

test('specials keep their place across pages, playing episode selected', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 3 })
    await reloadWebClient(page)
    const playing = await jf.itemId(testShowEpisode(1, 6))
    await jf.play(page, playing)
    await openPreview(page)
    await expect(isSelected(page, playing)).toBeAttached()

    // First window: pages 2 and 3. Page 1 gets prepended.
    await scrollList(page, 'start')
    await expect(listEntries(page)).toHaveCount(seasonOneInAiredOrder.length)
    expect(await jf.names(await listedIds(page))).toEqual(seasonOneInAiredOrder)
    await expect(isSelected(page, playing)).toBeAttached()
})
