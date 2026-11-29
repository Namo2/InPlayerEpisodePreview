import { type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { collectionMovie, homeVideo, partMovie, sharedMovie, testShowEpisode, versionMovie } from '../lib/media'
import {
    expectPlaying, groupEntries, isSelected, letLateAnswerArrive, listedIds, listEntries, openDetails, openPreview, playButton, playedCount,
    popupTitle, reloadWebClient, scrollList, titleCount,
} from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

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

// The movie is also in its own group, which comes first.
test('played toggle in a containing collection: that group counts it', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const movie = await jf.itemId(collectionMovie('C'))
    await jf.setPlayed(movie, false)

    await page.goto('/web/')
    await jf.play(page, movie)
    await openPreview(page)
    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Plugin Test Collection' }).click()
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    const before = await playedCount(titleCount(page), 3)

    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(movie)).Played, { message: 'played on the server' }).toBe(true)
    await expect(titleCount(page)).toHaveText(`${before + 1}/3 watched`)
})

// 10.10 and 10.11 remove duplicates when they add items to a playlist (PlaylistManager), Jellyfin v12 doesn't.
test('same item twice in a playlist: each copy expands and starts on its own', { tag: minimalView }, async ({ page, jf, server }) => {
    test.skip(server !== '12', 'Only Jellyfin v12 keeps duplicates in a playlist.')
    const [one, two, three] = await Promise.all((['One', 'Two', 'Three'] as const).map(name => jf.itemId(sharedMovie(name))))
    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'Duplicate Test Playlist', Ids: [one, two, three, two], UserId: jf.provision.userId, MediaType: 'Video',
    })
    try {
        await openDetails(page, playlistId)
        await jf.ensureRemoteControl(page)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)

        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Duplicate Test Playlist')
        expect(await listedIds(page)).toEqual([one, two, three, two])

        const [firstCopy, secondCopy] = [1, 3].map(i => listEntries(page).nth(i))
        await secondCopy.locator('.previewItemContainer').click()
        await expect(secondCopy.locator('.previewListItemContent')).toBeVisible()
        await expect(firstCopy.locator('.previewListItemContent')).toBeHidden()

        await secondCopy.locator('.previewPlayButton').click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(two)
    } finally {
        await jf.api('DELETE', `/Items/${playlistId}`)
    }
})

test('played toggle in the own group, then switch to a containing collection: it counts the toggle', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const [a, b, c] = await Promise.all((['A', 'B', 'C'] as const).map(letter => jf.itemId(collectionMovie(letter))))
    await jf.setPlayed(c, false)
    const playedBefore = (await Promise.all([a, b].map(id => jf.userData(id)))).filter(data => data.Played).length

    await page.goto('/web/')
    await jf.play(page, c)
    await openPreview(page)
    // Containing collections load in the background. The group list shows them once loaded.
    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page)).toHaveCount(3)
    await groupEntries(page).filter({ hasText: 'Search Collections/Playlists' }).click()

    await page.locator(`.previewItemEntry[data-id="${c}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(c)).Played, { message: 'played on the server' }).toBe(true)

    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Plugin Test Collection' }).click()
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    await expect(titleCount(page)).toHaveText(`${playedBefore + 1}/3 watched`)
})

// The server caches a playlist's children for 5 min. Adding an item drops that cache (ItemUpdated).
test('item added to a playlist: listed after a reload', async ({ page, jf }) => {
    const [one, two] = await Promise.all((['One', 'Two'] as const).map(name => jf.itemId(sharedMovie(name))))
    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'Growing Test Playlist', Ids: [one], UserId: jf.provision.userId, MediaType: 'Video',
    })
    try {
        await openDetails(page, playlistId)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Growing Test Playlist')
        expect(await listedIds(page)).toEqual([one])

        await jf.api('POST', `/Playlists/${playlistId}/Items?ids=${two}&userId=${jf.provision.userId}`)
        await reloadWebClient(page)
        await page.waitForLoadState('networkidle')
        await openDetails(page, playlistId)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Growing Test Playlist')
        expect(await listedIds(page)).toEqual([one, two])
    } finally {
        await jf.api('DELETE', `/Items/${playlistId}`)
    }
})

// Shared Movie Two is in no provisioned collection or playlist. Three is in "Folder Test Playlist".
test('new playlist with the playing movie: in the group list after a reload', async ({ page, jf }) => {
    const movie = await jf.itemId(sharedMovie('Two'))
    await page.goto('/web/')
    await jf.play(page, movie)
    await openPreview(page)
    await page.locator('#previewPopup .previewPopupTitle').click()
    // Negative check: the containing collections load after the first render of the group list.
    await page.waitForTimeout(1000)
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Search Collections/Playlists'])

    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'New Test Playlist', Ids: [movie], UserId: jf.provision.userId, MediaType: 'Video',
    })
    try {
        await reloadWebClient(page)
        await jf.play(page, movie)
        await openPreview(page)
        await page.locator('#previewPopup .previewPopupTitle').click()
        await expect(groupEntries(page)).toHaveCount(2)
        expect((await groupEntries(page).locator('.actionSheetItemText').allTextContents()).sort())
            .toEqual(['New Test Playlist', 'Search Collections/Playlists'])
    } finally {
        await jf.api('DELETE', `/Items/${playlistId}`)
    }
})

const openGroupList = (page: Page): Promise<void> => page.locator('#previewPopup .previewPopupTitle h1').click()
const groupNames = async (page: Page): Promise<string[]> =>
    (await page.locator('#popupContentContainer [id^="group-"] .actionSheetItemText').allTextContents()).sort()
/** Numbers in the entries' title rows, in list order. Empty for an entry without one. */
const entryNumbers = (page: Page): Promise<string[]> => listEntries(page).evaluateAll(entries =>
    entries.map(entry => entry.querySelector('.previewItemTitle > span')?.textContent ?? ''))

async function startFromDetails(page: Page, jf: Jellyfin, containerId: string, itemId: string): Promise<void> {
    // A remote PlayNow on the details page counts like Play on that page.
    await openDetails(page, containerId)
    await jf.play(page, itemId)
}

async function recordedSource(page: Page, jf: Jellyfin): Promise<number> {
    const deviceId: string = await page.evaluate(() => (window as any).ApiClient.deviceId())
    const res = await fetch(`${jf.baseURL}/InPlayerPreview/Users/${jf.provision.userId}/${encodeURIComponent(deviceId)}/SourceCollection`,
        { headers: { Authorization: `MediaBrowser Token="${jf.provision.apiKey}"` } })
    await res.arrayBuffer()
    return res.status
}

test('SearchContainingCollections off, movie alone: no title, no group list, no search', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ SearchContainingCollections: false })
    const searches: string[] = []
    page.on('request', request => {
        if (request.url().includes('/ContainingCollections')) searches.push(request.url())
    })
    const movie = await jf.itemId(collectionMovie('C'))
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)
    await jf.play(page, movie)
    await openPreview(page)

    expect(await listedIds(page)).toEqual([movie])
    await expect(page.locator('#popupTitleContainer')).toBeHidden()
    expect(searches).toEqual([])
})

test('SearchContainingCollections off, started from a playlist: only that playlist', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ SearchContainingCollections: false })
    await startFromDetails(page, jf, jf.provision.playlistId, await jf.itemId(collectionMovie('C')))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')

    await openGroupList(page)
    await letLateAnswerArrive(page)
    expect(await groupNames(page)).toEqual(['Plugin Test Playlist'])
})

test('started from a playlist: the collection is listed too, the playlist once', async ({ page, jf }) => {
    await startFromDetails(page, jf, jf.provision.playlistId, await jf.itemId(collectionMovie('C')))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')

    await openGroupList(page)
    await expect(page.locator('#popupContentContainer [id^="group-"]')).toHaveCount(2)
    expect(await groupNames(page)).toEqual(['Plugin Test Collection', 'Plugin Test Playlist'])
})

test('started from a collection: the playlist is listed too', async ({ page, jf }) => {
    await startFromDetails(page, jf, jf.provision.collectionId, await jf.itemId(collectionMovie('C')))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')

    await openGroupList(page)
    await expect(page.locator('#popupContentContainer [id^="group-"]')).toHaveCount(2)
    expect(await groupNames(page)).toEqual(['Plugin Test Collection', 'Plugin Test Playlist'])
})

// Version Movie is in no provisioned collection or playlist.
test('movie in no collection or playlist: only its own group', async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')

    await openGroupList(page)
    await letLateAnswerArrive(page)
    await expect(page.locator('#popupContentContainer .previewScrollSpinner')).toHaveCount(0)
    expect(await groupNames(page)).toEqual(['Search Collections/Playlists'])
})

test("a movie's own group shows no entry number", async ({ page, jf }) => {
    const movie = await jf.itemId(collectionMovie('C'))
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)
    await jf.play(page, movie)
    await openPreview(page)
    expect(await listedIds(page)).toEqual([movie])
    expect(await entryNumbers(page)).toEqual([''])
})

test('playlist across pages (page size 2): numbered by position, also the prepended entries', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 2 })
    const members = await Promise.all([sharedMovie('One'), sharedMovie('Two'), sharedMovie('Three'), versionMovie, partMovie, 'homevideos/Clip 2.webm']
        .map(p => jf.itemId(p)))
    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'Paging Test Playlist', Ids: members, UserId: jf.provision.userId, MediaType: 'Video',
    })
    // Part Movie's second part is listed after it (DisplayAdditionalVideoParts, default on)
    const entries = [...members.slice(0, 5), await jf.additionalPart(members[4]), members[5]]
    try {
        // Last entry: the first window holds entries 5 to 7, the first pages get prepended.
        await startFromDetails(page, jf, playlistId, members[5])
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Paging Test Playlist')
        await expect(isSelected(page, members[5])).toBeAttached()
        for (let i = 0; i < 6 && await listEntries(page).count() < 7; i++) {
            await scrollList(page, 'start')
            await page.waitForTimeout(300)
        }
        await expect(listEntries(page)).toHaveCount(7)
        expect(await listedIds(page)).toEqual(entries)
        expect(await entryNumbers(page)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
    } finally {
        await jf.api('DELETE', `/Items/${playlistId}`)
    }
})

test("started at the playlist's last entry (page size 1): that entry selected, the rest loads before it", async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 1 })
    const clip = await jf.itemId(homeVideo)
    await startFromDetails(page, jf, jf.provision.playlistId, clip)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, clip)).toBeAttached()

    for (let i = 0; i < 6 && await listEntries(page).count() < 4; i++) {
        await scrollList(page, 'start')
        await page.waitForTimeout(300)
    }
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie C', 'Episode 1x02', 'Episode 2x01', 'Clip 1'])
    await expect(isSelected(page, clip)).toBeAttached()
})

test('▶ on another movie in a containing collection: reopen stays in the collection, that movie selected', { tag: minimalView }, async ({ page, jf }) => {
    const [c, b] = await Promise.all([collectionMovie('C'), collectionMovie('B')].map(p => jf.itemId(p)))
    await page.goto('/web/')
    await jf.clearSourceCollection(page, jf.provision.userId)
    await jf.play(page, c)
    await openPreview(page)
    await openGroupList(page)
    await groupEntries(page).filter({ hasText: 'Plugin Test Collection' }).click()
    await playButton(page, b).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started movie' }).toBe(b)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    await expect(isSelected(page, b)).toBeAttached()
})

test('▶ on another entry of the playlist group: reopen stays in the playlist, that entry selected', { tag: minimalView }, async ({ page, jf }) => {
    const episode = await jf.itemId(testShowEpisode(2, 1))
    await startFromDetails(page, jf, jf.provision.playlistId, await jf.itemId(collectionMovie('C')))
    await openPreview(page)
    await playButton(page, episode).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(episode)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, episode)).toBeAttached()
})

test('next in a playlist from a movie to an episode: stays in the playlist, the episode selected', async ({ page, jf }) => {
    const episode = await jf.itemId(testShowEpisode(1, 2))
    await openDetails(page, jf.provision.playlistId)
    await jf.ensureRemoteControl(page)
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(episode)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, episode)).toBeAttached()
})

const nonMemberCases: [string, (jf: Jellyfin) => string][] = [
    ['playlist', jf => jf.provision.playlistId],
    ['collection', jf => jf.provision.collectionId],
]
for (const [name, containerOf] of nonMemberCases) {
    test(`a movie that is no member, started on a ${name} page: its own group, the source is gone`, async ({ page, jf }) => {
        const movie = await jf.itemId(partMovie)
        await startFromDetails(page, jf, containerOf(jf), movie)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
        expect(await recordedSource(page, jf)).toBe(404)
    })
}

// Part 2 is no member itself. Its stacked movie is one.
const stackedMemberCases: [string, (jf: Jellyfin, ids: string[]) => Promise<string>][] = [
    ['playlist', async (jf, ids) => (await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'Part Test Playlist', Ids: ids, UserId: jf.provision.userId, MediaType: 'Video',
    })).Id],
    ['collection', async (jf, ids) => (await jf.api<{ Id: string }>('POST', `/Collections?name=Part%20Test%20Collection&ids=${ids.join(',')}`)).Id],
]
for (const [name, create] of stackedMemberCases) {
    for (const withParts of [true, false]) {
        test(`stacked movie in a ${name}, started on its page, part 2 playing, parts ${withParts ? 'listed' : 'not listed'}: the ${name} stays the group`,
            { tag: minimalView }, async ({ page, jf, pluginConfig }) => {
                await pluginConfig.set({ DisplayAdditionalVideoParts: withParts, WatchCountDisplayMode: 0 })
                const [other, stacked] = await Promise.all([sharedMovie('Two'), partMovie].map(p => jf.itemId(p)))
                const secondPart = await jf.additionalPart(stacked)
                const containerId = await create(jf, [other, stacked])
                try {
                    await startFromDetails(page, jf, containerId, stacked)
                    await openPreview(page)
                    const title = await popupTitle(page).textContent()
                    expect(title).toMatch(/^Part Test (Playlist|Collection)$/)
                    await page.mouse.click(10, 10)
                    await expect(page.locator('#previewPopup')).toHaveCount(0)

                    await jf.next(page)
                    expect(await jf.nowPlaying(page)).toBe(secondPart)
                    await openPreview(page)
                    await expect(popupTitle(page)).toHaveText(title!)
                    const listed = await listedIds(page)
                    const expected = withParts ? [other, stacked, secondPart] : [other, stacked]
                    expect([...listed].sort()).toEqual([...expected].sort())
                    if (withParts) expect(listed.indexOf(secondPart), 'part right after its movie').toBe(listed.indexOf(stacked) + 1)
                    await expect(titleCount(page)).toHaveText(new RegExp(`^\\d/${expected.length} watched$`))
                    // Without parts the movie's entry stands in for its playing part
                    const playing = withParts ? secondPart : stacked
                    await expect(isSelected(page, playing)).toBeAttached()
                    await expect(playButton(page, playing)).toBeDisabled()
                    expect(await recordedSource(page, jf)).toBe(200)
                } finally {
                    await jf.api('DELETE', `/Items/${containerId}`)
                }
            })
    }
}

for (const withParts of [true, false]) {
    test(`stacked movie played alone, part 2 playing, parts ${withParts ? 'listed' : 'not listed'}: the movie's own group and its playlists`,
        async ({ page, jf, pluginConfig }) => {
            await pluginConfig.set({ DisplayAdditionalVideoParts: withParts })
            const stacked = await jf.itemId(partMovie)
            const secondPart = await jf.additionalPart(stacked)
            const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
                Name: 'Part Search Playlist', Ids: [stacked], UserId: jf.provision.userId, MediaType: 'Video',
            })
            try {
                await page.goto('/web/')
                await jf.clearSourceCollection(page, jf.provision.userId)
                await jf.play(page, stacked)
                await jf.next(page)
                expect(await jf.nowPlaying(page)).toBe(secondPart)

                await openPreview(page)
                await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
                expect(await listedIds(page)).toEqual(withParts ? [stacked, secondPart] : [stacked])
                await expect(isSelected(page, withParts ? secondPart : stacked)).toBeAttached()
                await page.locator('#previewPopup .previewPopupTitle').click()
                await expect(groupEntries(page).filter({ hasText: 'Part Search Playlist' }), 'playlist of the movie').toHaveCount(1)
            } finally {
                await jf.api('DELETE', `/Items/${playlistId}`)
            }
        })
}

test('back to the playlist page and Play again: the playlist again', async ({ page, jf }) => {
    await openDetails(page, jf.provision.playlistId)
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')

    await page.goBack()
    await page.waitForURL(url => url.hash.includes(`id=${jf.provision.playlistId}`))
    await expect(page.locator('.btnPlay:visible').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
})

// Reload: the frontend keeps groups for 5 minutes, this checks what the server answers.
test('playlist deleted after starting from it: the next playback gets the default groups', async ({ page, jf }) => {
    const movie = await jf.itemId(sharedMovie('Two'))
    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: 'Deleted Test Playlist', Ids: [movie], UserId: jf.provision.userId, MediaType: 'Video',
    })
    let deleted = false
    try {
        await startFromDetails(page, jf, playlistId, movie)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Deleted Test Playlist')

        await jf.api('DELETE', `/Items/${playlistId}`)
        deleted = true
        await reloadWebClient(page)
        await jf.play(page, movie)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
        expect(await listedIds(page)).toEqual([movie])
    } finally {
        if (!deleted) await jf.api('DELETE', `/Items/${playlistId}`)
    }
})
