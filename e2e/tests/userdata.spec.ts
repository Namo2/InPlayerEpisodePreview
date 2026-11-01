import { testShowEpisode } from '../lib/media'
import { groupEntries, openPreview, playedCount, popupTitle, titleCount } from '../lib/player'
import { expect, test } from '../lib/test'

// Season 1: 8 episodes + special 0x01. Server state carries over between tests of one run, so counts are relative.
// Each test changes a different episode.
const seasonSize = 9
const watchedCount = (played: number): string => `${played}/${seasonSize} watched`

test.beforeEach(async ({ page, pluginConfig }) => {
    // Count mode: "<played>/<total> watched" instead of minutes.
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    await page.goto('/web/')
})

test('played toggle on an entry marks it played and counts it', async ({ page, jf }) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    const other = await jf.itemId(testShowEpisode(1, 5))
    await openPreview(page)
    const before = await playedCount(titleCount(page), seasonSize)

    await page.locator(`#playStateButton-${other}`).click()
    await expect.poll(async () => (await jf.userData(other)).Played, { message: 'played on the server' }).toBe(true)
    // Toggled locally and confirmed by UserDataChanged: counted once.
    await expect(titleCount(page)).toHaveText(watchedCount(before + 1))
})

test('played and favorite from another client show up live (UserDataChanged)', async ({ page, jf }) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    const other = await jf.itemId(testShowEpisode(1, 6))
    await openPreview(page)
    const before = await playedCount(titleCount(page), seasonSize)

    await jf.setPlayed(other, true)
    await jf.api('POST', `/UserFavoriteItems/${other}?userId=${jf.provision.userId}`)

    await expect(titleCount(page)).toHaveText(watchedCount(before + 1))
    // jellyfin-web's own buttons, they update themselves.
    await expect(page.locator(`#playStateButton-${other}`)).toHaveAttribute('data-played', 'true')
    await expect(page.locator(`#favoriteButton-${other}`)).toHaveAttribute('data-isfavorite', 'true')
})

test('watched count includes changes made after the season was listed', async ({ page, jf }) => {
    const playing = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, playing)
    await openPreview(page)
    const before = await playedCount(titleCount(page), seasonSize)

    // No live update needed: fresh page, fresh count from the server.
    await jf.setPlayed(await jf.itemId(testShowEpisode(1, 7)), true)
    await page.reload()
    await jf.play(page, playing)
    await openPreview(page)
    await expect(titleCount(page)).toHaveText(watchedCount(before + 1))
})

// Special 0x01 airs inside season 1, so it is listed in both groups.
test('entry listed in two loaded groups: played toggle counts in the group on screen', async ({ page, jf }) => {
    const special = await jf.itemId(testShowEpisode(0, 1))
    await jf.setPlayed(special, false)
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)

    const pick = async (group: string): Promise<void> => {
        await page.locator('#previewPopup .previewPopupTitle').click()
        await groupEntries(page).filter({ hasText: group }).click()
        await expect(popupTitle(page)).toHaveText(group)
    }
    await pick('Specials')
    await expect(page.locator(`#playStateButton-${special}`)).toBeAttached()
    await pick('Season 1')
    const before = await playedCount(titleCount(page), seasonSize)

    await page.locator(`#playStateButton-${special}`).click()
    await expect.poll(async () => (await jf.userData(special)).Played, { message: 'played on the server' }).toBe(true)
    await expect(titleCount(page)).toHaveText(watchedCount(before + 1))
})
