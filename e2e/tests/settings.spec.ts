import { type Page } from '@playwright/test'
import { collectionMovie, homeVideo, testShowEpisode } from '../lib/media'
import { expectNoPreviewButton, isSelected, openDetails, openPreview, popupTitle, reloadWebClient, showOsd } from '../lib/player'
import { expect, test } from '../lib/test'

// BaseItemKind values, as stored in EnabledItemTypes. Default: Series, Movie, Video, BoxSet.
const series = 28
const movie = 13
const video = 35
const boxSet = 5

/** The plugin's answer for the item's type, as JSON. */
const previewType = (page: Page, itemId: string): Promise<string> =>
    page.waitForResponse(r => r.url().includes(`/Items/${itemId}/PreviewItemType`)).then(r => r.json())

test('item type not enabled: no OSD button, enabled types still get it', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [series, video, boxSet] })
    await page.goto('/web/')

    const movieId = await jf.itemId(collectionMovie('A'))
    const movieType = page.waitForResponse(r => r.url().includes(`/Items/${movieId}/PreviewItemType`))
    await jf.play(page, movieId)
    expect(await (await movieType).json()).toBe('Movie')
    await expectNoPreviewButton(page)

    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
})

// A recorded collection makes the movie a BoxSet, which is enabled.
test('queue from an enabled to a disabled type: the button goes away on the next entry', async ({ page, jf, pluginConfig }) => {
    test.fail(true, 'Known bug: the plugin stops watching the playing item once the button exists (preloadObserver, InPlayerPreview.ts). The button stays.')
    await pluginConfig.set({ EnabledItemTypes: [series, video, boxSet] })
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)

    const movieId = await jf.itemId(collectionMovie('A'))
    await jf.play(page, [await jf.itemId(testShowEpisode(1, 4)), movieId])
    await showOsd(page)
    await expect(page.locator('#popupPreviewButton')).toHaveCount(1)

    await jf.next(page)
    await expect(page.locator(`[data-type="video-osd"]:not(.hide) .btnUserRating[data-id="${movieId}"]`)).toBeAttached()
    await expectNoPreviewButton(page)
})

test('queue from a disabled to an enabled type: the button shows on the next entry', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [series, video, boxSet] })
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)

    const episodeId = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, [await jf.itemId(collectionMovie('A')), episodeId])
    await expectNoPreviewButton(page)

    await jf.next(page)
    await openPreview(page)
    await expect(isSelected(page, episodeId)).toBeAttached()
})

test('Series off: an episode gets no button, no preview data loads', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [movie, video, boxSet] })
    const previewData: string[] = []
    page.on('request', request => {
        if (request.url().includes('/PreviewData')) previewData.push(request.url())
    })
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)

    const episode = await jf.itemId(testShowEpisode(1, 4))
    const type = previewType(page, episode)
    await jf.play(page, episode)
    expect(await type).toBe('Episode')
    await expectNoPreviewButton(page)
    expect(previewData).toEqual([])
})

// A bare video at the library root counts as Folder, which the Video setting covers.
test('Video off: a bare video gets no button', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [series, movie, boxSet] })
    await page.goto('/web/')
    // Clip 1 is in the test playlist. As its source, the playlist would make it a BoxSet type.
    await jf.clearSourceCollection(page, jf.provision.userId)

    const clip = await jf.itemId(homeVideo)
    const type = previewType(page, clip)
    await jf.play(page, clip)
    expect(await type).toBe('Folder')
    await expectNoPreviewButton(page)
})

test('BoxSet off: a movie started from its collection gets no button, the same movie alone gets one', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [series, movie, video] })
    const member = await jf.itemId(collectionMovie('B'))
    // A remote PlayNow on the details page counts like Play on that page.
    await openDetails(page, jf.provision.collectionId)
    const fromCollection = previewType(page, member)
    await jf.play(page, member)
    expect(await fromCollection).toBe('BoxSet')
    await expectNoPreviewButton(page)

    await reloadWebClient(page)
    await jf.clearSourceCollection(page, jf.provision.userId)
    const alone = previewType(page, member)
    await jf.play(page, member)
    expect(await alone).toBe('Movie')
    await openPreview(page)
})

test('Series off, BoxSet on: an episode started from a playlist gets a button', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [movie, video, boxSet] })
    const episode = await jf.itemId(testShowEpisode(2, 1))
    await openDetails(page, jf.provision.playlistId)
    const type = previewType(page, episode)
    await jf.play(page, episode)
    expect(await type).toBe('Playlist')

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, episode)).toBeAttached()
})

const pluginLogs = (page: Page): { type: string, text: string }[] => {
    const logs: { type: string, text: string }[] = []
    page.on('console', message => {
        if (message.text().startsWith('[InPlayerEpisodePreview]')) logs.push({ type: message.type(), text: message.text() })
    })
    return logs
}

test('LogLevel None: no plugin output in the console', async ({ page, jf, pluginConfig }) => {
    test.fail(true, 'Known bug: initialize() logs "initialized" before the settings arrive, at the default level Information.')
    await pluginConfig.set({ LogLevel: 0 })
    const logs = pluginLogs(page)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    expect(logs).toEqual([])
})

test('LogLevel Debug: debug output in the console', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ LogLevel: 3 })
    const logs = pluginLogs(page)
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    expect(logs.filter(log => log.type === 'debug').map(log => log.text)).toContainEqual(expect.stringContaining('Loading video view'))
})
