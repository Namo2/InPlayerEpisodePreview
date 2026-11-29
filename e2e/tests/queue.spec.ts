import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { bulkVideo, bulkVideoCount, collectionMovie, partMovie, sharedMovie, testShowEpisode, versionMovie } from '../lib/media'
import {
    expectPlaying, holdRequests, isSelected, listedIds, listEntries, openDetails, openPreview, playButton, playedCount, popupTitle,
    reloadWebClient, scrollList, titleCount,
} from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

// 12 stores the session's queue only on playback stop (jellyfin a3b2b9c07f), the first entry still sees the old queue.
// So the tests check from the second entry on, where all versions have it.

test.beforeEach(async ({ page, jf, playQueue }, testInfo) => {
    if (!testInfo.title.startsWith('DisablePlayQueue')) await playQueue.enable()
    await page.goto('/web/')
    // Earlier tests can leave a source playlist for this device.
    await jf.clearSourceCollection(page, jf.provision.userId)
})

/** Test Show, not in series order. Entries 5 and 6 come from different seasons: the season cached for entry 5 lacks entry 6. */
const shuffledEpisodes: [number, number][] = [[2, 1], [1, 3], [2, 4], [1, 1], [1, 7], [2, 2], [1, 5], [2, 5]]

const groupIds = (page: Page): Locator => page.locator('#popupContentContainer [id^="group-"]')
const openGroupList = (page: Page): Promise<void> => page.locator('#previewPopup .previewPopupTitle h1').click()
const groupNames = async (page: Page): Promise<string[]> =>
    (await groupIds(page).locator('.actionSheetItemText').allTextContents()).sort()
/** Numbers in the entries' title rows, in list order. */
const entryNumbers = (page: Page): Promise<string[]> => listEntries(page).evaluateAll(entries =>
    entries.map(entry => entry.querySelector('.previewItemTitle > span')?.textContent ?? ''))

/** Scrolls the list until it holds that many entries. One scroll near an end loads one page. */
async function scrollUntil(page: Page, to: 'end' | 'start', count: number): Promise<void> {
    for (let i = 0; i < 8 && await listEntries(page).count() < count; i++) {
        await scrollList(page, to)
        await page.waitForTimeout(300)
    }
    await expect(listEntries(page)).toHaveCount(count)
}

/** The plugin's answer for an item of the playing session. The frontend's groups cache can't answer it. */
const previewGroupNames = (page: Page, itemId: string): Promise<string[]> => page.evaluate(async itemId => {
    const api = (window as any).ApiClient
    const url = api.getUrl(`/InPlayerPreview/Users/${api.getCurrentUserId()}/${api.deviceId()}/Items/${itemId}/PreviewData`, { includePlayQueue: true })
    const data: { Groups: { GroupName: string }[] } = await api.ajax({ type: 'GET', url, dataType: 'json' })
    return data.Groups.map(g => g.GroupName)
}, itemId)

const sessionQueue = async (page: Page, jf: Jellyfin): Promise<string[]> =>
    ((await jf.session(page)).NowPlayingQueue ?? []).map(q => q.Id)

test('DisablePlayQueue from the server: queue in another order keeps the season', async ({ page, jf }) => {
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[1])

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(isSelected(page, queue[1])).toBeAttached()
})

test('queue in another order ("Shuffle") shows as "Play Queue"', async ({ page, jf }, testInfo) => {
    // Second entry from another season than the first.
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[1])

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual(queue)
    await expect(isSelected(page, queue[1])).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('play-queue.png') })
})

test('starting an entry from the "Play Queue" group keeps the queue', { tag: minimalView }, async ({ page, jf }) => {
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2), testShowEpisode(2, 1)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')

    // Not the first entry: needs the right start index, too.
    await playButton(page, queue[2]).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(queue[2])

    // A lost queue would go on with 1x03, the series order of a single episode id.
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[3])
})

test('additional parts: listed after their video in the "Play Queue" group', async ({ page, jf }, testInfo) => {
    const [before, stacked, after] = await Promise.all([collectionMovie('A'), partMovie, collectionMovie('B')].map(p => jf.itemId(p)))
    const secondPart = await jf.additionalPart(stacked)
    await jf.play(page, [before, stacked, after])
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(stacked)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual([before, stacked, secondPart, after])
    await page.screenshot({ path: testInfo.outputPath('play-queue-parts.png') })
})

test('DisplayAdditionalVideoParts off: "Play Queue" group without additional parts', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ DisplayAdditionalVideoParts: false })
    await reloadWebClient(page)
    const queue = await Promise.all([collectionMovie('A'), partMovie, collectionMovie('B')].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual(queue)
})

test('starting an entry of a queue with parts: each part plays once', { tag: minimalView }, async ({ page, jf }) => {
    const [first, stacked, last] = await Promise.all([collectionMovie('A'), partMovie, collectionMovie('B')].map(p => jf.itemId(p)))
    const secondPart = await jf.additionalPart(stacked)
    await jf.play(page, [first, stacked, last])
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')

    await playButton(page, first).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(first)

    // jellyfin-web adds parts by itself. The plugin must not send them, too.
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(stacked)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(secondPart)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(last)
})

test('movie with an additional part played alone: its parts are no "Play Queue"', async ({ page, jf }) => {
    const stacked = await jf.itemId(partMovie)
    await jf.play(page, stacked)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([stacked, await jf.additionalPart(stacked)])
})

test('second part of a movie playing: listed and selected', async ({ page, jf }) => {
    const stacked = await jf.itemId(partMovie)
    const secondPart = await jf.additionalPart(stacked)
    await jf.play(page, stacked)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(secondPart)

    await openPreview(page)
    await expect(isSelected(page, secondPart)).toBeAttached()
})

// PlayNow loads the items by id, so a duplicate id gets lost. PlayLast appends a second copy.
test('same item twice in the queue: each copy expands and starts on its own', { tag: minimalView }, async ({ page, jf, server }) => {
    await page.clock.install()
    await reloadWebClient(page)
    const [a, b] = await Promise.all([collectionMovie('A'), collectionMovie('B')].map(p => jf.itemId(p)))
    await jf.play(page, [a, b])
    await jf.api('POST', `/Sessions/${(await jf.session(page)).Id}/Playing?playCommand=PlayLast&itemIds=${a}`)
    // The next entry must start with the copy in the session's queue. 10.x reports the added copy right away.
    // 12 stores the queue only on the stop of the first entry, and no event tells when jellyfin-web added it.
    if (server === '12') await page.waitForTimeout(1000)
    else await expect.poll(async () => (await jf.session(page)).NowPlayingQueue?.length, { message: 'copy in the session queue' }).toBe(3)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(b)

    // 10.x listed the queue for the first entry, without the copy. The groups cache keeps that for 5 minutes.
    await page.clock.fastForward('05:01')
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual([a, b, a])

    const [firstCopy, , secondCopy] = [0, 1, 2].map(i => listEntries(page).nth(i))
    await secondCopy.locator('.previewItemContainer').click()
    await expect(secondCopy.locator('.previewListItemContent')).toBeVisible()
    await expect(firstCopy.locator('.previewListItemContent')).toBeHidden()

    await secondCopy.locator('.previewPlayButton').click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(a)
    // Last queue entry: nothing follows. Started at the first copy, B would come next.
    await jf.command(page, 'NextTrack')
    await page.waitForTimeout(2000)
    expect(await jf.nowPlaying(page)).toBe(a)
})

test('queue: second entry in the same season as the first', async ({ page, jf, server }) => {
    test.fail(server === '12', 'Known bug on 12: the popup reuses the cached season of the first entry (groups cache, 5 min), '
        + 'which got no queue group because of the stale session queue. 10.x shows the queue already on the first entry.')

    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(1, 2), testShowEpisode(2, 3)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[1])

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual(queue)
})

test('queue in series order: the season, not "Play Queue"', async ({ page, jf }) => {
    // The order check skips what the queue leaves out, e.g. the specials between the seasons.
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(2, 5)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 2')
    // 0x02 and 2x01 to 2x05.
    await expect(listEntries(page)).toHaveCount(6)
    await expect(isSelected(page, queue[1])).toBeAttached()
})

test('a movie played alone after a "Play Queue": its own group', async ({ page, jf }) => {
    const [a, b] = await Promise.all([collectionMovie('A'), collectionMovie('B')].map(p => jf.itemId(p)))
    await jf.play(page, [b, a])
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')

    // Stop first. A new video view drops the cached groups.
    await jf.command(page, 'Stop')
    await page.waitForURL(url => !url.href.includes('/video'))
    await jf.play(page, a)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([a])
})

test('reopen after ▶ in the "Play Queue": still the queue, the started entry selected', { tag: minimalView }, async ({ page, jf }) => {
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2), testShowEpisode(2, 1)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await playButton(page, queue[2]).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(queue[2])
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual(queue)
    await expect(isSelected(page, queue[2])).toBeAttached()
})

test('paging with EpisodePageSize 2: window around the playing entry, numbered by position', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 2 })
    await reloadWebClient(page)
    const queue = await Promise.all(shuffledEpisodes.map(([season, episode]) => jf.itemId(testShowEpisode(season, episode))))
    // The list loads the first page by itself once it shows. Held, so the window shows alone.
    const releaseFirstPage = await holdRequests(page, url => url.pathname.endsWith('/Items')
        && url.searchParams.get('startIndex') === '0' && url.searchParams.get('limit') === '2')
    await jf.play(page, queue, { startIndex: 4 })
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[5])

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await expect(isSelected(page, queue[5])).toBeAttached()
    // Page 3 of 4 and one page on each side.
    expect(await listedIds(page)).toEqual(queue.slice(2))
    releaseFirstPage()
    await scrollUntil(page, 'start', 8)
    expect(await listedIds(page)).toEqual(queue)
    expect(await entryNumbers(page)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
})

// Pins today's behaviour. The queue group counts as a source collection, so the search runs for the playing movie.
test('movie C in a "Play Queue": the group list adds its collection and playlist', async ({ page, jf }) => {
    const queue = await Promise.all([collectionMovie('A'), collectionMovie('C'), collectionMovie('B')].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')

    await openGroupList(page)
    await expect(groupIds(page)).toHaveCount(3)
    expect(await groupNames(page)).toEqual(['Play Queue', 'Plugin Test Collection', 'Plugin Test Playlist'])

    await groupIds(page).filter({ hasText: 'Plugin Test Collection' }).click()
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie A', 'Collection Movie B', 'Collection Movie C'])
})

test('Shuffle on a playlist page: "Play Queue" in the shuffled order instead of the playlist', async ({ page, jf, server }) => {
    test.fail(server === '12', 'Known bug on 12: the popup reuses the group cached for the first entry, which got no queue group because of the stale '
        + 'session queue. That group holds every entry. The server answer is right.')
    const { Items } = await jf.api<{ Items: { Id: string }[] }>('GET', `/Playlists/${jf.provision.playlistId}/Items?userId=${jf.provision.userId}`)
    const playlist = Items.map(i => i.Id)
    await openDetails(page, jf.provision.playlistId)
    await jf.ensureRemoteControl(page)
    await page.locator('.btnShuffle:visible').click()
    await expectPlaying(page)
    await jf.next(page)

    // Each version has the queue from the second entry on.
    const queue = await sessionQueue(page, jf)
    expect([...queue].sort()).toEqual([...playlist].sort())
    test.skip(queue.join() === playlist.join(), 'Shuffle kept the playlist order, the playlist is right then')

    const playing = (await jf.nowPlaying(page))!
    expect(await previewGroupNames(page, playing), 'server answer').toEqual(['Play Queue'])
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual(queue)
    await expect(isSelected(page, playing)).toBeAttached()
})

// jellyfin-web asks for a collection's items without a sort order. 12 answers in name order, 10.x by release date, like the plugin's list.
// Here the two orders differ.
test('Play on a collection page: the collection if the play order is the same, else "Play Queue"', async ({ page, jf, server }) => {
    test.fail(server === '12', 'Known bug on 12: the popup reuses the group cached for the first entry, which got no queue group because of the stale '
        + 'session queue. That group holds every entry. The server answer is right.')
    const [one, two, three] = await Promise.all([sharedMovie('One'), sharedMovie('Two'), sharedMovie('Three')].map(p => jf.itemId(p)))
    const { Id: collectionId } = await jf.api<{ Id: string }>('POST', `/Collections?name=Order%20Test%20Collection&ids=${two},${three},${one}`)
    try {
        await openDetails(page, collectionId)
        await jf.ensureRemoteControl(page)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await jf.next(page)

        const queue = await sessionQueue(page, jf)
        expect(queue).toEqual(server === '12' ? [one, three, two] : [one, two, three])
        const title = server === '12' ? 'Play Queue' : 'Order Test Collection'
        expect(await previewGroupNames(page, queue[1]), 'server answer').toEqual([title])
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText(title)
        expect(await listedIds(page)).toEqual(queue)
    } finally {
        await jf.api('DELETE', `/Items/${collectionId}`)
    }
})

test('version switch in the "Play Queue": the queue goes on', async ({ page, jf }) => {
    const queue = await Promise.all([collectionMovie('A'), versionMovie, collectionMovie('B')].map(p => jf.itemId(p)))
    const movie = queue[1]
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')

    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
    await expect(select).toBeEnabled()
    const playing = await select.inputValue()
    const other = (await select.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))).find(v => v !== playing)!
    await select.selectOption(other)
    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`).click()
    await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(other)
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await expect(isSelected(page, movie)).toBeAttached()
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[2])
})

test('queue grows after listing (PlayLast): the open list pages on from its snapshot', async ({ page, jf, pluginConfig, server }) => {
    await pluginConfig.set({ EpisodePageSize: 3 })
    await reloadWebClient(page)
    const queue = await Promise.all(shuffledEpisodes.map(([season, episode]) => jf.itemId(testShowEpisode(season, episode))))
    const added = await jf.itemId(collectionMovie('A'))
    // The list asks for the last page by itself once it shows. Held until the queue grew.
    const releaseLastPage = await holdRequests(page, url => url.pathname.endsWith('/Items') && url.searchParams.get('startIndex') === '6')
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    // Pages 1 and 2 of 3.
    await expect(listEntries(page)).toHaveCount(6)

    await jf.api('POST', `/Sessions/${(await jf.session(page)).Id}/Playing?playCommand=PlayLast&itemIds=${added}`)
    // 10.x stores the longer queue with the next report. 12 stores it only on stop, then this test checks less.
    if (server === '12') await page.waitForTimeout(1000)
    else await expect.poll(async () => (await sessionQueue(page, jf)).length, { message: 'queue grew' }).toBe(9)
    releaseLastPage()
    await scrollUntil(page, 'end', 8)
    await page.waitForTimeout(1000)
    expect(await listedIds(page)).toEqual(queue)
})

// jellyfin-web reports the shuffle toggle without the queue. The server keeps the old order.
test('shuffle toggled in the player: the list stays in series order', async ({ page, jf, server }) => {
    const first = await jf.itemId(testShowEpisode(1, 1))
    // A single episode id plays the rest of its series, in order.
    await jf.play(page, first)
    // 10.x has it from the start report.
    const inOrder = await sessionQueue(page, jf)
    await jf.api('POST', `/Sessions/${(await jf.session(page)).Id}/Command`, { Name: 'SetShuffleQueue', Arguments: { ShuffleMode: 'Shuffle' } })
    if (server === '12') await expect.poll(async () => (await jf.session(page)).PlayState?.PlaybackOrder, { message: 'shuffle on' }).toBe('Shuffle')
    // jellyfin-web 10.x reports ShuffleMode, a field the server doesn't read. Nothing to wait for.
    else await page.waitForTimeout(2000)

    expect(await previewGroupNames(page, first), 'server answer').toEqual(['Specials', 'Season 1', 'Season 2'])
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, first)).toBeAttached()

    if (server !== '12') {
        // The toggle took effect: the next start reports the shuffled queue.
        await jf.next(page)
        const shuffled = await sessionQueue(page, jf)
        expect([...shuffled].sort()).toEqual([...inOrder].sort())
        expect(shuffled).not.toEqual(inOrder)
    }
})

// jellyfin-web loads at most 300 items by id for one PlayNow (getItemsForPlayback). So ▶ in the "Play Queue" group sends at most 300
// (MaxPlayRequestItems in StartMedia): the started entry and the ones after it, filled up with the ones before it.

/**
 * Plays all Bulk Videos as a queue, in reverse: not the library's order, so it lists as "Play Queue". Then moves to the second entry.
 * The second half comes with PlayLast: one PlayNow takes 300. Halves also keep the query string below Kestrel's 8 KB request line.
 * The clock has to be installed before the page loaded. It skips the groups cache's 5 minutes: the first entry cached the queue
 * without the second half on 10.x, and the library on 12 (stale session queue).
 */
async function playLongQueue(page: Page, jf: Jellyfin): Promise<string[]> {
    const queue = await Promise.all(Array.from({ length: bulkVideoCount }, (_, i) => jf.itemId(bulkVideo(bulkVideoCount - i))))
    const half = queue.length / 2
    await jf.play(page, queue.slice(0, half))
    // jellyfin-web reports the queue right after PlayLast added to it (playlistitemadd).
    const added = page.waitForRequest(request => request.url().endsWith('/Sessions/Playing/Progress')
        && request.postDataJSON()?.NowPlayingQueue?.length === queue.length)
    await jf.api('POST', `/Sessions/${(await jf.session(page)).Id}/Playing?playCommand=PlayLast&itemIds=${queue.slice(half).join(',')}`)
    await added
    await jf.next(page)
    // 12 stores the queue from the first entry's stop.
    await expect.poll(async () => (await sessionQueue(page, jf)).length, { message: 'whole queue in the session' }).toBe(queue.length)
    await page.clock.fastForward('05:01')
    return queue
}

test('queue of 320 entries: listed whole, ▶ sends the started entry and the 299 after it', { tag: minimalView }, async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    await page.clock.install()
    await reloadWebClient(page)
    const queue = await playLongQueue(page, jf)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await expect(isSelected(page, queue[1])).toBeAttached()
    await playedCount(titleCount(page), queue.length)

    await playButton(page, queue[5]).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(queue[5])
    // 12 stores the new queue on the next stop.
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[6])
    await expect.poll(() => sessionQueue(page, jf), { message: 'queue sent with ▶' }).toEqual(queue.slice(5, 305))
})

test('queue of 320 entries: ▶ with fewer than 299 entries after it sends the last 300', { tag: minimalView }, async ({ page, jf }) => {
    await page.clock.install()
    await reloadWebClient(page)
    const queue = await playLongQueue(page, jf)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    // Pages 1 and 2 around the playing entry. Page 3 holds entry 26.
    await scrollUntil(page, 'end', 30)

    await playButton(page, queue[25]).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(queue[25])
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(queue[26])
    await expect.poll(() => sessionQueue(page, jf), { message: 'queue sent with ▶' }).toEqual(queue.slice(20))
})
