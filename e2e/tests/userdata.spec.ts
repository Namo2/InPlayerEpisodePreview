import { type Page } from '@playwright/test'
import { type Jellyfin, ticksPerSecond } from '../lib/jellyfin'
import { collectionMovie, sharedMovie, testShowEpisode } from '../lib/media'
import { groupEntries, openDetails, openPreview, playedCount, popupTitle, progressBar, reloadWebClient, titleCount } from '../lib/player'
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

    await page.locator(`.previewItemEntry[data-id="${other}"] .previewPlayStateButton`).click()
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
    await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewPlayStateButton`)).toHaveAttribute('data-played', 'true')
    await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewFavoriteButton`)).toHaveAttribute('data-isfavorite', 'true')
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
    await expect(page.locator(`.previewItemEntry[data-id="${special}"] .previewPlayStateButton`)).toBeAttached()
    await pick('Season 1')
    const before = await playedCount(titleCount(page), seasonSize)

    await page.locator(`.previewItemEntry[data-id="${special}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(special)).Played, { message: 'played on the server' }).toBe(true)
    await expect(titleCount(page)).toHaveText(watchedCount(before + 1))
})

test('favorite toggle: on and off on the server, the button follows', async ({ page, jf }) => {
    const other = await jf.itemId(testShowEpisode(1, 8))
    await jf.api('DELETE', `/UserFavoriteItems/${other}?userId=${jf.provision.userId}`)
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    const button = page.locator(`.previewItemEntry[data-id="${other}"] .previewFavoriteButton`)
    await expect(button).not.toHaveAttribute('data-isfavorite', 'true')

    await button.click()
    await expect.poll(async () => (await jf.userData(other)).IsFavorite, { message: 'favorite on the server' }).toBe(true)
    await expect(button).toHaveAttribute('data-isfavorite', 'true')

    await button.click()
    await expect.poll(async () => (await jf.userData(other)).IsFavorite, { message: 'no favorite on the server' }).toBe(false)
    await expect(button).not.toHaveAttribute('data-isfavorite', 'true')
})

test('played toggle on a played entry: unplayed on the server, count goes down', async ({ page, jf }) => {
    const other = await jf.itemId(testShowEpisode(1, 3))
    await jf.setPlayed(other, true)
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    const before = await playedCount(titleCount(page), seasonSize)

    await page.locator(`.previewItemEntry[data-id="${other}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(other)).Played, { message: 'unplayed on the server' }).toBe(false)
    await expect(titleCount(page)).toHaveText(watchedCount(before - 1))
})

/** Saved state of an entry, to put it back after the test. */
async function keepUserData(jf: Jellyfin, ids: string[]): Promise<() => Promise<void>> {
    const saved = await Promise.all(ids.map(async id => ({ id, data: await jf.userData(id) })))
    return async () => {
        for (const { id, data } of saved) {
            await jf.setPlayed(id, data.Played)
            await jf.setPosition(id, data.PlaybackPositionTicks / ticksPerSecond)
        }
    }
}

/** Opens the list, lets the server change one entry's played state and another's position, then lists again. */
async function changeBetweenListings(page: Page, jf: Jellyfin, start: () => Promise<void>, played: string, resumed: string): Promise<void> {
    await jf.setPlayed(played, false)
    await jf.setPlayed(resumed, false)
    await start()
    await openPreview(page)
    await expect(page.locator(`.previewItemEntry[data-id="${played}"] .previewPlayStateButton`)).not.toHaveAttribute('data-played', 'true')
    await expect(progressBar(page, resumed)).toHaveCount(0)

    await jf.setPlayed(played, true)
    await jf.setPosition(resumed, 20)
    await reloadWebClient(page)
    await start()
    await openPreview(page)
    await expect(page.locator(`.previewItemEntry[data-id="${played}"] .previewPlayStateButton`)).toHaveAttribute('data-played', 'true')
    await expect(progressBar(page, resumed)).toHaveAttribute('style', /width:\s*33\./)
}

test('changes by another client between two listings: a season shows them after a reload', async ({ page, jf }) => {
    const [playing, played, resumed] = await Promise.all([testShowEpisode(1, 4), testShowEpisode(1, 1), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
    const restore = await keepUserData(jf, [played, resumed])
    try {
        await changeBetweenListings(page, jf, () => jf.play(page, playing), played, resumed)
    } finally {
        await restore()
    }
})

test('changes by another client between two listings: a collection shows them after a reload', async ({ page, jf }) => {
    const [playing, played, resumed] = await Promise.all((['B', 'A', 'C'] as const).map(letter => jf.itemId(collectionMovie(letter))))
    const restore = await keepUserData(jf, [played, resumed])
    try {
        await changeBetweenListings(page, jf, async () => {
            await openDetails(page, jf.provision.collectionId)
            await jf.play(page, playing)
        }, played, resumed)
        await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    } finally {
        await restore()
    }
})

test('changes by another client between two listings: a playlist shows them after a reload', async ({ page, jf }) => {
    const [playing, played, resumed] = await Promise.all((['One', 'Two', 'Three'] as const).map(name => jf.itemId(sharedMovie(name))))
    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'Userdata Test Playlist', Ids: [playing, played, resumed], UserId: jf.provision.userId, MediaType: 'Video',
    })
    const restore = await keepUserData(jf, [played, resumed])
    try {
        await changeBetweenListings(page, jf, async () => {
            await openDetails(page, playlistId)
            await jf.play(page, playing)
        }, played, resumed)
        await expect(popupTitle(page)).toHaveText('Userdata Test Playlist')
    } finally {
        await restore()
        await jf.api('DELETE', `/Items/${playlistId}`)
    }
})
