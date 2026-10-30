import { collectionMovie, homeVideo } from '../lib/media'
import { groupEntries, isSelected, listedIds, openPreview, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

test('movie: collections and playlists that hold it show as groups', async ({ page, jf }, testInfo) => {
    await page.goto('/web/')
    // A single movie id plays alone. A single episode id would be expanded to its series.
    await jf.play(page, await jf.itemId(collectionMovie('C')))
    await openPreview(page)
    // SearchContainingCollections (default on) renames the movie's own group.
    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')

    await page.locator('#previewPopup .previewPopupTitle').click()
    // The containing collections load after the first render of the group list.
    await expect(groupEntries(page)).toHaveCount(3)
    expect((await groupEntries(page).locator('.actionSheetItemText').allTextContents()).sort())
        .toEqual(['Plugin Test Collection', 'Plugin Test Playlist', 'Search Collections/Playlists'])
    await page.screenshot({ path: testInfo.outputPath('containing-groups.png') })

    await groupEntries(page).filter({ hasText: 'Plugin Test Collection' }).click()
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie A', 'Collection Movie B', 'Collection Movie C'])
})

test('started from a playlist page: the playlist is the group', async ({ page, jf }, testInfo) => {
    // The plugin records the playlist as source on the details page, if the very next route is the player.
    await page.goto(`/web/#/details?id=${jf.provision.playlistId}`)
    await expect(page.getByText('Plugin Test Playlist').first()).toBeVisible()
    await page.waitForLoadState('networkidle')

    const clip = await jf.itemId(homeVideo)
    await jf.play(page, clip)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    // Playlist order, mixed item types.
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie C', 'Episode 1x02', 'Episode 2x01', 'Clip 1'])
    await expect(isSelected(page, clip)).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('playlist.png') })
})
