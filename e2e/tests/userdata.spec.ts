import { testShowEpisode } from '../lib/media'
import { openPreview, playedCount, titleCount } from '../lib/player'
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

test('played and favorite from another client show up live (UserDataChanged)', async ({ page, jf, server }) => {
    test.fail(server === '12', 'Known bug on 12: DataFetcher listens on Events.on(ApiClient, "message"), '
        + 'which jellyfin-web 12 no longer fires. Messages come through ApiClient.subscribe([types], handler) there.')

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

test('watched count includes changes made after the season was listed', async ({ page, jf, server }) => {
    test.fail(server === '12', 'Known bug on 12: GetWatchStats calls IUserDataManager.GetUserData on BaseItems from the plugin\'s '
        + 'folder cache (5 min). 12 reads item.UserData of that instance (no user data cache any more), so it is stale.')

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
