import { collectionMovie, homeVideo, longShowEpisode, testShowEpisode } from '../lib/media'
import { expectPlaying, isSelected, listedIds, listEntries, openDetails, openPreview, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

// Playback started with jellyfin-web's own buttons. The other specs use the remote control API.
// These tests don't pause: they take a fraction of a clip, and pausing would need a remote-controllable session.

test('episode details page, Play: its season, no queue group', async ({ page, jf }) => {
    const episode = await jf.itemId(testShowEpisode(2, 4))
    await openDetails(page, episode)
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(isSelected(page, episode)).toBeAttached()
})

test('playlist details page, Play: playlist is the group, first entry selected', async ({ page, jf }) => {
    await openDetails(page, jf.provision.playlistId)
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie C', 'Episode 1x02', 'Episode 2x01', 'Clip 1'])
    await expect(isSelected(page, await jf.itemId(collectionMovie('C')))).toBeAttached()
})

test('playlist details page, click on an entry: playlist is the group, that entry selected', async ({ page, jf }) => {
    const entry = await jf.itemId(testShowEpisode(2, 1))
    await openDetails(page, jf.provision.playlistId)
    // data-action="playallfromhere" on the row.
    await page.locator(`[data-playlistid][data-id="${entry}"]:visible`).click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, entry)).toBeAttached()
})

test('collection details page, play button on a card: collection is the group, that movie selected', async ({ page, jf }, testInfo) => {
    const movie = await jf.itemId(collectionMovie('B'))
    await openDetails(page, jf.provision.collectionId)
    const card = page.locator(`.card[data-collectionid][data-id="${movie}"]:visible`)
    await card.hover()
    await card.locator('.cardOverlayButton[data-action="resume"]').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie A', 'Collection Movie B', 'Collection Movie C'])
    await expect(isSelected(page, movie)).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('collection.png') })
})

// Not a details page, so only the plugin's click capture can see where the playback came from.
test('playlists library, play button on the playlist card: playlist is the group', async ({ page, jf }) => {
    const { Items } = await jf.api<{ Items: { Id: string, CollectionType?: string }[] }>('GET', `/UserViews?userId=${jf.provision.userId}`)
    const view = Items.find(v => v.CollectionType === 'playlists')!
    // The library card leads to list.html on 10.10, list on 10.11 and the newer playlists page on 12.
    await page.goto('/web/')
    await page.locator(`.card[data-id="${view.Id}"]:visible`).click()
    const card = page.locator(`.card[data-id="${jf.provision.playlistId}"]:visible`)
    await expect(card).toBeVisible()
    await page.waitForLoadState('networkidle')
    await card.hover()
    // data-action is "resume" on 10.x, "play" on 12.
    await card.locator('.cardOverlayFab-primary').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, await jf.itemId(collectionMovie('C')))).toBeAttached()
})

test('series details page, Shuffle: queue shows as "Play Queue", playing entry selected', async ({ page, jf, server, playQueue }, testInfo) => {
    test.skip(server === '12', 'Queue group on 12 comes from the second entry on, and a one-season show then hits the pinned groups cache bug (queue.spec.ts).')

    const { Items } = await jf.api<{ Items: { SeriesId: string }[] }>('GET', `/Items?userId=${jf.provision.userId}&ids=${await jf.itemId(longShowEpisode(1))}`)
    await playQueue.enable()
    await page.goto(`/web/#/details?id=${Items[0].SeriesId}`)
    const shuffle = page.locator('.btnShuffle:visible')
    await expect(shuffle).toBeVisible()
    await page.waitForLoadState('networkidle')
    await shuffle.click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await expect(page.locator('#popupContentContainer .selectedListItem')).toHaveCount(1)
    await expect(listEntries(page).first()).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('shuffle.png') })
})

test.describe('source playlist gets cleared', () => {
    test.beforeEach(async ({ page, jf }) => {
        await openDetails(page, jf.provision.playlistId)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
        await page.goBack()
        await page.waitForURL(url => !url.href.includes('/video'))
    })

    // Collection Movie C is in the playlist. A source that stayed would list the playlist again.
    test('by starting a member from its own details page', async ({ page, jf }) => {
        const member = await jf.itemId(collectionMovie('C'))
        await openDetails(page, member)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)

        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
        expect(await listedIds(page)).toEqual([member])
    })

    test('by the home page', async ({ page, jf, server }) => {
        test.fail(server === '1010', 'Known bug on 10.10: DASHBOARD_ROUTE_PATH is /home, the home route of 10.10 is /home.html. So the source stays.')

        const member = await jf.itemId(homeVideo)
        await page.goto(`/web/#/${server === '1010' ? 'home.html' : 'home'}`)
        await expect(page.locator('.homePage:visible')).toBeVisible()
        await page.waitForLoadState('networkidle')
        await jf.play(page, member)

        await openPreview(page)
        await expect(popupTitle(page)).not.toHaveText('Plugin Test Playlist')
        expect(await jf.names(await listedIds(page))).toEqual(['Clip 1', 'Clip 2'])
    })
})
