import { collectionMovie, partMovie, testShowEpisode } from '../lib/media'
import { isSelected, listedIds, openPreview, playButton, popupTitle, reloadWebClient } from '../lib/player'
import { expect, test } from '../lib/test'

// 12 stores the session's queue only on playback stop (jellyfin a3b2b9c07f), the first entry still sees the old queue.
// So the tests check from the second entry on, where all versions have it.

test.beforeEach(async ({ page, playQueue }, testInfo) => {
    if (!testInfo.title.startsWith('DisablePlayQueue')) await playQueue.enable()
    await page.goto('/web/')
})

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

test('starting an entry from the "Play Queue" group keeps the queue', async ({ page, jf }) => {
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

test('starting an entry of a queue with parts: each part plays once', async ({ page, jf }) => {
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
    expect(await listedIds(page)).toEqual([stacked])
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
