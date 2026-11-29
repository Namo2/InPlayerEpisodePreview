import { type Locator, type Page } from '@playwright/test'
import { folderVideo, homeVideo, sharedMovie, versionMovie } from '../lib/media'
import {
    groupEntries, holdRequests, isSelected, listedIds, listEntries, openPreview, playButton, popupTitle, reloadWebClient, scrollList, titleCount,
} from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

test.beforeEach(async ({ page, pluginConfig }, testInfo) => {
    if (testInfo.title.startsWith('DisplayMovieFolderSiblings on')) await pluginConfig.set({ DisplayMovieFolderSiblings: true })
    await page.goto('/web/')
})

test('DisplayMovieFolderSiblings off (default): a movie in a shared folder lists alone', async ({ page, jf }) => {
    const movie = await jf.itemId(sharedMovie('Two'))
    await jf.play(page, movie)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([movie])
})

test('DisplayMovieFolderSiblings on: the folder is the group, movies in name order, one starts from the list', { tag: minimalView }, async ({ page, jf }) => {
    const movie = await jf.itemId(sharedMovie('Two'))
    const sibling = await jf.itemId(sharedMovie('Three'))
    await jf.play(page, movie)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Shared Folder')
    expect(await jf.names(await listedIds(page))).toEqual(['Shared Movie One', 'Shared Movie Three', 'Shared Movie Two'])
    await expect(isSelected(page, movie)).toBeAttached()

    await playButton(page, sibling).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(sibling)
})

// A movie folder with only versions of one movie is no folder item. The movie's parent is the library then.
test('DisplayMovieFolderSiblings on: a movie in its own folder lists alone, not the whole library', async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([movie])
})

test('bare video at the library root: lists the videos next to it, playing one selected', async ({ page, jf }) => {
    const clip = await jf.itemId(homeVideo)
    await jf.play(page, clip)
    await openPreview(page)

    expect(await jf.names(await listedIds(page))).toEqual(['Clip 1', 'Clip 2'])
    await expect(isSelected(page, clip)).toBeAttached()
})

test('bare video at the library root: title names the library, title click lists only that library', async ({ page, jf }, testInfo) => {
    await jf.play(page, await jf.itemId(homeVideo))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Home Videos')

    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Home Videos'])
    await page.screenshot({ path: testInfo.outputPath('library-root-groups.png') })

    await groupEntries(page).click()
    await expect(popupTitle(page)).toHaveText('Home Videos')
    expect(await jf.names(await listedIds(page))).toEqual(['Clip 1', 'Clip 2'])
})

// Library "Folder Videos", see folderVideo(). Empty Folder has no videos, so no group.
const rootGroups = ['Long Trip', 'Stacked', 'Trip A', 'Trip B', 'Videos']
const tripBGroups = ['Day 1', 'Day 2', 'Videos']
const Count = 0

const openGroupList = (page: Page): Promise<void> => page.locator('#previewPopup .previewPopupTitle h1').click()
const groupNames = (page: Page): Locator => groupEntries(page).locator('.actionSheetItemText')
const checkedGroup = (page: Page): Locator => groupEntries(page).filter({ has: page.locator('.material-icons.check') }).locator('.actionSheetItemText')
const groupCount = (page: Page, name: string): Locator =>
    groupEntries(page).filter({ hasText: name }).locator('.previewGroupWatchedCountText')
/** Numbers in the entries' title rows, in list order. */
const entryNumbers = (page: Page): Promise<string[]> => listEntries(page).evaluateAll(entries =>
    entries.map(entry => entry.querySelector('.previewItemTitle > span')?.textContent ?? ''))

test('video in a subfolder: the parent\'s subfolders and "Videos" for its loose videos, own folder active', async ({ page, jf }) => {
    const beach = await jf.itemId(folderVideo('Trip A/Beach'))
    await jf.play(page, beach)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Trip A')
    expect(await jf.names(await listedIds(page))).toEqual(['Beach', 'Hike'])
    await expect(isSelected(page, beach)).toBeAttached()

    await openGroupList(page)
    await expect(groupNames(page)).toHaveText(rootGroups)
    await expect(checkedGroup(page)).toHaveText(['Trip A'])
})

test('video in a nested subfolder: the subfolders of its parent, "Videos" holds the parent\'s own video', async ({ page, jf }) => {
    const morning = await jf.itemId(folderVideo('Trip B/Day 1/Morning'))
    await jf.play(page, morning)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Day 1')
    await expect(isSelected(page, morning)).toBeAttached()

    await openGroupList(page)
    await expect(groupNames(page)).toHaveText(tripBGroups)
    await groupEntries(page).filter({ hasText: 'Videos' }).click()
    await expect(popupTitle(page)).toHaveText('Videos')
    expect(await jf.names(await listedIds(page))).toEqual(['Arrival'])
})

test('video in a folder with subfolders: the subfolders and "Videos", that one active', async ({ page, jf }) => {
    const arrival = await jf.itemId(folderVideo('Trip B/Arrival'))
    await jf.play(page, arrival)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Videos')
    expect(await listedIds(page)).toEqual([arrival])

    await openGroupList(page)
    await expect(groupNames(page)).toHaveText(tripBGroups)
    await expect(checkedGroup(page)).toHaveText(['Videos'])
})

test('loose video at the library root next to subfolders: "Videos", the empty folder not listed', async ({ page, jf }) => {
    const loose = await jf.itemId(folderVideo('Loose Clip'))
    await jf.play(page, loose)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Videos')
    expect(await listedIds(page)).toEqual([loose])

    await openGroupList(page)
    await expect(groupNames(page)).toHaveText(rootGroups)
    await expect(checkedGroup(page)).toHaveText(['Videos'])
})

test('another folder from the group list: its videos, ▶ starts one', { tag: minimalView }, async ({ page, jf }) => {
    const arrival = await jf.itemId(folderVideo('Trip B/Arrival'))
    await jf.play(page, await jf.itemId(folderVideo('Trip A/Beach')))
    await openPreview(page)
    await openGroupList(page)
    await groupEntries(page).filter({ hasText: 'Trip B' }).click()
    await expect(popupTitle(page)).toHaveText('Trip B')
    expect(await listedIds(page)).toEqual([arrival])

    await playButton(page, arrival).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started video' }).toBe(arrival)
})

test('stacked video in a folder: its parts listed and counted', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: Count, ShowWatchedCount: true })
    await reloadWebClient(page)
    const [concert, encore] = await Promise.all([folderVideo('Stacked/Concert-part1'), folderVideo('Stacked/Encore')].map(p => jf.itemId(p)))
    const secondPart = await jf.additionalPart(concert)
    await jf.play(page, concert)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Stacked')
    expect(await listedIds(page)).toEqual([concert, secondPart, encore])
    await expect(titleCount(page)).toHaveText(/^\d\/3 watched$/)
})

test("a folder's count in the group list includes the parts", async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: Count, ShowWatchedCount: true })
    await reloadWebClient(page)
    await jf.play(page, await jf.itemId(folderVideo('Trip A/Beach')))
    await openPreview(page)
    await openGroupList(page)
    await expect(groupCount(page, 'Stacked')).toHaveText(/^\d\/3 watched$/)
    await expect(groupCount(page, 'Long Trip')).toHaveText(/^\d+\/12 watched$/)
})

test('DisplayAdditionalVideoParts off: no parts in a folder, the counts follow', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ DisplayAdditionalVideoParts: false, WatchCountDisplayMode: Count, ShowWatchedCount: true })
    await reloadWebClient(page)
    const [concert, encore] = await Promise.all([folderVideo('Stacked/Concert-part1'), folderVideo('Stacked/Encore')].map(p => jf.itemId(p)))
    await jf.play(page, concert)
    await openPreview(page)
    expect(await listedIds(page)).toEqual([concert, encore])
    await expect(titleCount(page)).toHaveText(/^\d\/2 watched$/)

    await openGroupList(page)
    await expect(groupCount(page, 'Stacked')).toHaveText(/^\d\/2 watched$/)
})

// jellyfin-web queues additional parts only after a Movie or an Episode. A stacked home video ends after its first part.
test('second part of a stacked video in a folder: ▶ starts it, reopen selects it', { tag: minimalView }, async ({ page, jf }) => {
    const concert = await jf.itemId(folderVideo('Stacked/Concert-part1'))
    const secondPart = await jf.additionalPart(concert)
    await jf.play(page, concert)
    await openPreview(page)
    await playButton(page, secondPart).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started part' }).toBe(secondPart)
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Stacked')
    await expect(isSelected(page, secondPart)).toBeAttached()
})

// No cached group: the part gets the groups of its stacked video from the server.
test('second part of a stacked video in a folder played on its own: the folder, the part selected', async ({ page, jf }) => {
    const [concert, encore] = await Promise.all([folderVideo('Stacked/Concert-part1'), folderVideo('Stacked/Encore')].map(p => jf.itemId(p)))
    const secondPart = await jf.additionalPart(concert)
    await jf.play(page, secondPart)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Stacked')
    expect(await listedIds(page)).toEqual([concert, secondPart, encore])
    await expect(isSelected(page, secondPart)).toBeAttached()
})

test('DisplayAdditionalVideoParts off: second part played on its own, its stacked video selected', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ DisplayAdditionalVideoParts: false })
    await reloadWebClient(page)
    const [concert, encore] = await Promise.all([folderVideo('Stacked/Concert-part1'), folderVideo('Stacked/Encore')].map(p => jf.itemId(p)))
    await jf.play(page, await jf.additionalPart(concert))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Stacked')
    expect(await listedIds(page)).toEqual([concert, encore])
    await expect(isSelected(page, concert)).toBeAttached()
})

test('paging in a folder (page size 3): window around the playing video, numbered by position', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 3 })
    await reloadWebClient(page)
    const stops = Array.from({ length: 12 }, (_, i) => `Stop ${String(i + 1).padStart(2, '0')}`)
    const playing = await jf.itemId(folderVideo('Long Trip/Stop 10'))
    // The list loads the page before the window by itself once it shows. Held, so the window shows alone.
    const releasePageBefore = await holdRequests(page, url => url.pathname.endsWith('/Items')
        && url.searchParams.get('startIndex') === '3' && url.searchParams.get('limit') === '3')
    await jf.play(page, playing)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Long Trip')
    await expect(isSelected(page, playing)).toBeAttached()
    // Page 4 of 4 and the page before: Stop 07 to 12.
    expect(await jf.names(await listedIds(page))).toEqual(stops.slice(6))

    releasePageBefore()
    for (let i = 0; i < 8 && await listEntries(page).count() < 12; i++) {
        await scrollList(page, 'start')
        await page.waitForTimeout(300)
    }
    expect(await jf.names(await listedIds(page))).toEqual(stops)
    expect(await entryNumbers(page)).toEqual(stops.map((_, i) => String(i + 1)))
})

test('DisplayMovieFolderSiblings on: the playlists that hold the movie join the group list', async ({ page, jf }) => {
    const three = await jf.itemId(sharedMovie('Three'))
    await jf.play(page, three)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Shared Folder')

    await openGroupList(page)
    // The containing collections load after the first render of the group list.
    await expect(groupEntries(page)).toHaveCount(2)
    expect((await groupNames(page).allTextContents()).sort()).toEqual(['Folder Test Playlist', 'Shared Folder'])
    await groupEntries(page).filter({ hasText: 'Folder Test Playlist' }).click()
    await expect(popupTitle(page)).toHaveText('Folder Test Playlist')
    expect(await listedIds(page)).toEqual([three])
})
