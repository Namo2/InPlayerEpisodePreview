import { type Page } from '@playwright/test'
import { authFile, type Jellyfin, type UserClient, videoState } from '../lib/jellyfin'
import { collectionMovie, flatShowEpisode, homeVideo, longShowEpisode, partMovie, sharedMovie, testShowEpisode, versionMovie } from '../lib/media'
import { expectNoPreviewButton, expectNoScriptRan, expectPlaying, groupEntries, isSelected, listedIds, logInThroughUi, openDetails, openPreview, playButton, popupTitle, scriptName, thumbnail } from '../lib/player'
import { requestsAnswered } from '../lib/requests'
import { expect, minimalView, test } from '../lib/test'

// Three users: dev (admin), viewer (all libraries), restricted (only Movies). Password = name.

const base = '/InPlayerPreview'
// Any device id, for requests without a browser session.
const device = 'e2e-probe'
const refused = [403, 404]

const titleBar = '#previewPopup .previewPopupTitle'

const groupNames = async (page: Page): Promise<string[]> =>
    (await groupEntries(page).locator('.actionSheetItemText').allTextContents()).sort()

test.describe('user id in the route', () => {
    type Ids = { movie: string, collection: string }
    const setSource = (userId: string, { collection }: Ids): string => `${base}/Users/${userId}/${device}/SourceCollection/${collection}`

    const endpoints: Record<string, (userId: string, ids: Ids) => string> = {
        PreviewItemType: (userId, { movie }) => `${base}/Users/${userId}/${device}/Items/${movie}/PreviewItemType`,
        PreviewData: (userId, { movie }) => `${base}/Users/${userId}/${device}/Items/${movie}/PreviewData`,
        'group items': (userId, { collection }) => `${base}/Users/${userId}/Groups/${collection}/Items`,
        WatchedCount: (userId, { collection }) => `${base}/Users/${userId}/Groups/${collection}/WatchedCount`,
        ContainingCollections: (userId, { movie }) => `${base}/Users/${userId}/Items/${movie}/ContainingCollections`,
        Versions: (userId, { movie }) => `${base}/Users/${userId}/Items/${movie}/Versions`,
        'source collection, read': userId => `${base}/Users/${userId}/${device}/SourceCollection`,
        'source collection, write': setSource,
    }

    for (const [name, path] of Object.entries(endpoints)) {
        test(`${name}: a non-admin can use their own id, not another user's`, async ({ jf, asUser }) => {
            const viewer = await asUser('viewer')
            const dev = jf.provision.userIds.dev
            const ids = { movie: await jf.itemId(collectionMovie('C')), collection: jf.provision.collectionId }
            // Something to read for "source collection, read".
            await jf.api('GET', setSource(viewer.userId, ids))
            await jf.api('GET', setSource(dev, ids))

            expect(await viewer.status(path(viewer.userId, ids)), 'own id').toBeLessThan(300)
            expect(refused, "dev's id").toContain(await viewer.status(path(dev, ids)))
        })
    }

    test('an admin can use another user id', async ({ jf, asUser }) => {
        const admin = await asUser('dev')
        const viewerId = jf.provision.userIds.viewer
        const ids = { movie: await jf.itemId(collectionMovie('C')), collection: jf.provision.collectionId }
        await jf.api('GET', setSource(viewerId, ids))

        for (const [name, path] of Object.entries(endpoints))
            expect(await admin.status(path(viewerId, ids)), name).toBeLessThan(300)
    })
})

test.describe('item from a library the user has no access to', () => {
    const endpoints: Record<string, (userId: string, itemId: string) => string> = {
        PreviewItemType: (userId, itemId) => `${base}/Users/${userId}/${device}/Items/${itemId}/PreviewItemType`,
        PreviewData: (userId, itemId) => `${base}/Users/${userId}/${device}/Items/${itemId}/PreviewData`,
        'group items': (userId, itemId) => `${base}/Users/${userId}/Groups/${itemId}/Items`,
        WatchedCount: (userId, itemId) => `${base}/Users/${userId}/Groups/${itemId}/WatchedCount`,
        ContainingCollections: (userId, itemId) => `${base}/Users/${userId}/Items/${itemId}/ContainingCollections`,
        Versions: (userId, itemId) => `${base}/Users/${userId}/Items/${itemId}/Versions`,
        description: (_, itemId) => `${base}/Items/${itemId}`,
    }

    const seasonOf = async (jf: Jellyfin, episode: string): Promise<string> =>
        (await jf.api<{ Items: { SeasonId: string }[] }>('GET', `/Items?userId=${jf.provision.userId}&ids=${episode}`)).Items[0].SeasonId

    test('Jellyfin itself hides it from that user', async ({ jf, asUser }) => {
        const restricted = await asUser('restricted')
        const episode = await jf.itemId(testShowEpisode(1, 1))
        expect(await restricted.status(`/Items/${episode}?userId=${restricted.userId}`)).toBe(404)
        // Not /Items?ids=: AddUserToQuery skips the user's libraries for explicit ids, so that one returns it.
        const { TotalRecordCount } = await restricted.api<{ TotalRecordCount: number }>('GET', `/Items?userId=${restricted.userId}&recursive=true&includeItemTypes=Episode&limit=1`)
        expect(TotalRecordCount).toBe(0)
    })

    for (const [name, path] of Object.entries(endpoints)) {
        test(`${name}: refused for an episode, works for a movie the user can see`, async ({ jf, asUser }) => {
            const restricted = await asUser('restricted')
            const allowed = await jf.itemId(collectionMovie('C'))
            const hidden = await jf.itemId(testShowEpisode(1, 1))

            expect(await restricted.status(path(restricted.userId, allowed)), 'visible movie').toBeLessThan(300)
            expect(refused, 'hidden episode').toContain(await restricted.status(path(restricted.userId, hidden)))
        })
    }

    for (const name of ['group items', 'WatchedCount']) {
        test(`${name}: refused for a season`, async ({ jf, asUser }) => {
            const restricted = await asUser('restricted')
            const season = await seasonOf(jf, await jf.itemId(testShowEpisode(1, 1)))
            expect(refused).toContain(await restricted.status(endpoints[name](restricted.userId, season)))
        })
    }
})

test.describe("another user's private playlist", () => {
    const containing = (client: UserClient, movie: string): Promise<{ GroupName: string }[]> =>
        client.api('GET', `${base}/Users/${client.userId}/Items/${movie}/ContainingCollections`)

    test('its owner gets it as a containing group', async ({ jf, asUser }) => {
        const owner = await asUser('dev')
        const groups = await containing(owner, await jf.itemId(collectionMovie('A')))
        expect(groups.map(g => g.GroupName).sort()).toEqual(['Plugin Test Collection', 'Private Test Playlist'])
    })

    test('another user does not', async ({ jf, asUser }) => {
        const viewer = await asUser('viewer')
        const groups = await containing(viewer, await jf.itemId(collectionMovie('A')))
        expect(groups.map(g => g.GroupName)).toEqual(['Plugin Test Collection'])
    })

    for (const endpoint of ['Items', 'WatchedCount']) {
        test(`${endpoint} by its id: refused for another user`, async ({ jf, asUser }) => {
            const viewer = await asUser('viewer')
            expect(refused).toContain(await viewer.status(`${base}/Users/${viewer.userId}/Groups/${jf.provision.privatePlaylistId}/${endpoint}`))
        })
    }

    test('recorded as source collection by another user: not used', async ({ jf, asUser }) => {
        const viewer = await asUser('viewer')
        const movie = await jf.itemId(collectionMovie('A'))
        await viewer.api('GET', `${base}/Users/${viewer.userId}/${device}/SourceCollection/${jf.provision.privatePlaylistId}`)

        expect(await viewer.api('GET', `${base}/Users/${viewer.userId}/${device}/Items/${movie}/PreviewItemType`)).toBe('Movie')
        const { Groups } = await viewer.api<{ Groups: { GroupName: string | null }[] }>('GET', `${base}/Users/${viewer.userId}/${device}/Items/${movie}/PreviewData`)
        expect(Groups.map(g => g.GroupName)).not.toContain('Private Test Playlist')
    })
})

test('restricted user: groups hold only the members they can see, count matches', async ({ jf, asUser }) => {
    const restricted = await asUser('restricted')
    const members = async (groupId: string): Promise<{ names: string[], total: number, counted: number }> => {
        const items = await restricted.api<{ Items: { Name: string }[], TotalRecordCount: number }>('GET', `${base}/Users/${restricted.userId}/Groups/${groupId}/Items?limit=100`)
        const count = await restricted.api<{ TotalItemCount: number }>('GET', `${base}/Users/${restricted.userId}/Groups/${groupId}/WatchedCount`)
        return { names: items.Items.map(i => i.Name), total: items.TotalRecordCount, counted: count.TotalItemCount }
    }

    // Episodes and the home video are in libraries this user can't see.
    expect(await members(jf.provision.playlistId)).toEqual({ names: ['Collection Movie C'], total: 1, counted: 1 })
    expect(await members(jf.provision.collectionId)).toEqual({ names: ['Collection Movie A', 'Collection Movie B', 'Collection Movie C'], total: 3, counted: 3 })
})

test('two users on one season: each sees their own played state and count', async ({ jf, asUser }) => {
    const admin = await asUser('dev')
    const viewer = await asUser('viewer')
    const forAdmin = await jf.itemId(longShowEpisode(20))
    const forViewer = await jf.itemId(longShowEpisode(21))
    const clients = [admin, viewer]
    const setPlayed = (client: UserClient, itemId: string, played: boolean): Promise<unknown> =>
        client.api(played ? 'POST' : 'DELETE', `/UserPlayedItems/${itemId}?userId=${client.userId}`)
    for (const client of clients) {
        await setPlayed(client, forAdmin, false)
        await setPlayed(client, forViewer, false)
    }

    const { ActiveGroupId: season } = await admin.api<{ ActiveGroupId: string }>('GET', `${base}/Users/${admin.userId}/${device}/Items/${forAdmin}/PreviewData`)
    const playedCount = async (client: UserClient): Promise<number> =>
        (await client.api<{ PlayedItemCount: number }>('GET', `${base}/Users/${client.userId}/Groups/${season}/WatchedCount`)).PlayedItemCount
    const played = async (client: UserClient, itemId: string): Promise<boolean> => {
        const { Items } = await client.api<{ Items: { Id: string, UserData: { Played: boolean } }[] }>('GET', `${base}/Users/${client.userId}/Groups/${season}/Items?limit=100`)
        return Items.find(i => i.Id === itemId)!.UserData.Played
    }
    const [adminBefore, viewerBefore] = [await playedCount(admin), await playedCount(viewer)]

    await setPlayed(admin, forAdmin, true)
    await setPlayed(viewer, forViewer, true)

    expect(await played(admin, forAdmin)).toBe(true)
    expect(await played(admin, forViewer)).toBe(false)
    expect(await played(viewer, forAdmin)).toBe(false)
    expect(await played(viewer, forViewer)).toBe(true)
    expect(await playedCount(admin)).toBe(adminBefore + 1)
    expect(await playedCount(viewer)).toBe(viewerBefore + 1)
})

test('Play Queue group of another user: refused', async ({ page, jf, asUser, playQueue }) => {
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
    await playQueue.enable()
    await page.goto('/web/')
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await page.locator(titleBar).click()
    const queueGroup = await groupEntries(page).filter({ hasText: 'Play Queue' }).getAttribute('data-id')

    const viewer = await asUser('viewer')
    expect(refused, "viewer's id").toContain(await viewer.status(`${base}/Users/${viewer.userId}/Groups/${queueGroup}/Items`))
    expect(refused, "dev's id").toContain(await viewer.status(`${base}/Users/${jf.provision.userIds.dev}/Groups/${queueGroup}/Items`))
})

test.describe('user switch', () => {
    // Own login. Logging out revokes the token, and the other tests share dev's saved one.
    test.use({ storageState: { cookies: [], origins: [] } })

    test('in one tab: the plugin asks the server for the containing groups of the new user', async ({ page, jf }) => {
        const movie = await jf.itemId(collectionMovie('A'))
        await page.goto('/web/')
        await logInThroughUi(page, 'dev', 'dev')
        await jf.play(page, movie)
        await openPreview(page)
        await page.locator(titleBar).click()
        await expect(groupEntries(page).filter({ hasText: 'Private Test Playlist' })).toHaveCount(1)

        await jf.command(page, 'Stop')
        await page.waitForURL(url => !url.href.includes('/video'))
        // A person logs out from a page that has loaded. The plugin's requests for this route could race the logout otherwise.
        // Not networkidle: the page reached it at its first load, the wait returns at once.
        await expect(page.locator('.homePage:visible')).toBeVisible()
        await requestsAnswered(page)
        // A reload would clear what the plugin remembers in this tab, and this test would prove nothing.
        await page.evaluate(() => { (window as any).__sameTab = true })
        await page.evaluate(() => (window as any).Dashboard.logout())
        await logInThroughUi(page, 'viewer', 'viewer')

        const asked: string[] = []
        page.on('request', request => {
            if (request.url().includes('/ContainingCollections')) asked.push(request.url())
        })
        await jf.play(page, movie)
        await openPreview(page)
        await page.locator(titleBar).click()
        await expect(groupEntries(page).filter({ hasText: 'Plugin Test Collection' })).toHaveCount(1)
        expect(await page.evaluate(() => (window as any).__sameTab), 'page got reloaded').toBe(true)
        // Checked apart from the group names: the server also lists the private playlist for viewer, see above.
        expect(asked.filter(url => url.includes(`/Users/${jf.provision.userIds.viewer}/`)), 'request for viewer').toHaveLength(1)
        expect(await groupNames(page)).toEqual(['Plugin Test Collection', 'Search Collections/Playlists'])
    })
})

test.describe('as a non-admin in the browser', () => {
    test.use({ storageState: async ({ server }, use) => use(authFile(server, 'viewer')) })

    test('plugin settings reach them', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ BlurThumbnail: true })
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await expect(thumbnail(page, playing)).toHaveClass(/\bblur\b/)
    })

    test("group list holds the shared collection, not another user's private playlist", async ({ page, jf }) => {
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(collectionMovie('A')))
        await openPreview(page)
        await page.locator(titleBar).click()
        await expect(groupEntries(page).filter({ hasText: 'Plugin Test Collection' })).toHaveCount(1)
        expect(await groupNames(page)).toEqual(['Plugin Test Collection', 'Search Collections/Playlists'])
    })

    test("public playlist with HTML in its name from another user: shows as text, runs nothing", async ({ page, jf }) => {
        const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
            Name: scriptName, Ids: [await jf.itemId(sharedMovie('One'))], UserId: jf.provision.userIds.dev, MediaType: 'Video', IsPublic: true,
        })
        try {
            await openDetails(page, playlistId)
            await page.locator('.btnPlay:visible').click()
            await expectPlaying(page)
            await openPreview(page)
            await page.locator(titleBar).click()
            await expect(groupEntries(page)).toHaveCount(1)
            await expectNoScriptRan(page, 'group list')
            await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(scriptName)
        } finally {
            await jf.api('DELETE', `/Items/${playlistId}`)
        }
    })

    test('seasons: playing one listed, others switchable, also specials', async ({ page, jf }) => {
        const playing = await jf.itemId(testShowEpisode(2, 2))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 2')
        await expect(isSelected(page, playing)).toBeAttached()

        await page.locator(titleBar).click()
        await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Specials', 'Season 1', 'Season 2'])
        await groupEntries(page).filter({ hasText: 'Specials' }).click()
        await expect(popupTitle(page)).toHaveText('Specials')
        expect(await jf.names(await listedIds(page))).toEqual(['Episode 0x01', 'Episode 0x02'])
    })

    // These seasons have no path.
    test('show without season folders: seasons switchable', async ({ page, jf }) => {
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 2')

        await page.locator(titleBar).click()
        await groupEntries(page).filter({ hasText: 'Season 1' }).click()
        await expect(popupTitle(page)).toHaveText('Season 1')
        expect(await jf.names(await listedIds(page))).toEqual(['Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 1x04'])
    })

    // The group is the library's physical folder.
    test('bare video at the library root: lists the videos next to it', async ({ page, jf }) => {
        const clip = await jf.itemId(homeVideo)
        await page.goto('/web/')
        await jf.play(page, clip)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Home Videos')
        expect(await jf.names(await listedIds(page))).toEqual(['Clip 1', 'Clip 2'])
        await expect(isSelected(page, clip)).toBeAttached()
    })

    test('started from a playlist page: the playlist with all entries', async ({ page, jf }) => {
        await openDetails(page, jf.provision.playlistId)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
        expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie C', 'Episode 1x02', 'Episode 2x01', 'Clip 1'])
    })
})

// Same items a user without library limits would get. All of these are in the one library this user can see.
test.describe('as a restricted user in the browser', () => {
    test.use({ storageState: async ({ server }, use) => use(authFile(server, 'restricted')) })

    test('started from a playlist page: only the entries they can see', async ({ page, jf }) => {
        const movie = await jf.itemId(collectionMovie('C'))
        await openDetails(page, jf.provision.playlistId)
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
        expect(await listedIds(page)).toEqual([movie])
        await expect(isSelected(page, movie)).toBeAttached()
    })

    // No access to the Collections library: Jellyfin's own collection list is empty for this user, too.
    test('containing groups: public playlist yes, collection no, switching lists only what they can see', async ({ page, jf }) => {
        const movie = await jf.itemId(collectionMovie('C'))
        await page.goto('/web/')
        // Test before started from the playlist. On 10.10 the home page doesn't clear that (known bug, webui.spec.ts).
        await jf.clearSourceCollection(page, jf.provision.userIds.restricted)
        await jf.play(page, movie)
        await openPreview(page)
        await page.locator(titleBar).click()
        await expect(groupEntries(page)).toHaveCount(2)
        expect(await groupNames(page)).toEqual(['Plugin Test Playlist', 'Search Collections/Playlists'])

        await groupEntries(page).filter({ hasText: 'Plugin Test Playlist' }).click()
        await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
        expect(await listedIds(page)).toEqual([movie])
    })

    test('DisplayMovieFolderSiblings on: the folder is the group', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ DisplayMovieFolderSiblings: true })
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(sharedMovie('Two')))
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Shared Folder')
        expect(await jf.names(await listedIds(page))).toEqual(['Shared Movie One', 'Shared Movie Three', 'Shared Movie Two'])
    })

    test('queue with an additional part: listed after its video, starting an entry keeps the queue', { tag: minimalView }, async ({ page, jf, playQueue }) => {
        const [first, stacked, last] = await Promise.all([collectionMovie('A'), partMovie, collectionMovie('B')].map(p => jf.itemId(p)))
        const secondPart = await jf.additionalPart(stacked)
        await playQueue.enable()
        await page.goto('/web/')
        await jf.play(page, [first, stacked, last])
        await jf.next(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Play Queue')
        expect(await listedIds(page)).toEqual([first, stacked, secondPart, last])

        await playButton(page, first).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(first)
        await jf.next(page)
        expect(await jf.nowPlaying(page)).toBe(stacked)
    })

    test('queue with an item from another library: not listed', async ({ page, jf, playQueue }) => {
        const [first, second, hidden] = await Promise.all([collectionMovie('A'), collectionMovie('B'), testShowEpisode(1, 1)].map(p => jf.itemId(p)))
        await playQueue.enable()
        await page.goto('/web/')
        await jf.play(page, [first, second, hidden])
        await jf.next(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Play Queue')
        expect(await listedIds(page)).toEqual([first, second])
    })

    // A part has its own item id, the plugin looks it up like any other item.
    test('second part of a movie playing: listed and selected', async ({ page, jf }) => {
        const stacked = await jf.itemId(partMovie)
        const secondPart = await jf.additionalPart(stacked)
        await page.goto('/web/')
        await jf.play(page, stacked)
        await jf.next(page)
        expect(await jf.nowPlaying(page)).toBe(secondPart)

        await openPreview(page)
        await expect(isSelected(page, secondPart)).toBeAttached()
    })

    test('alternate versions: listed, switch keeps the position', async ({ page, jf }) => {
        const movie = await jf.itemId(versionMovie)
        await page.goto('/web/')
        await jf.play(page, movie, { mediaSourceId: movie })
        await jf.seek(page, 20)
        await openPreview(page)

        const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
        await expect(select).toBeEnabled()
        await expect(select.locator('option')).toHaveText(['1080p', '4K'])
        const fourK = (await select.locator('option', { hasText: '4K' }).getAttribute('value'))!
        await select.selectOption(fourK)
        await page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`).click()

        await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
        await expect.poll(async () => (await videoState(page)).time, { message: 'position after switch' }).toBeGreaterThanOrEqual(19)
    })

    test.describe('with cinema mode', () => {
        test.use({ cinemaMode: true })

        // An intro has no parent and belongs to no library.
        test('pre-roll intro: recognized, no button, button once the movie plays', async ({ page, jf }) => {
            const movie = await jf.itemId(collectionMovie('C'))
            const { Items } = await jf.api<{ Items: { Id: string }[] }>('GET', `/Items/${movie}/Intros?userId=${jf.provision.userId}`)
            const intro = Items[0].Id

            await page.goto('/web/')
            const introType = page.waitForResponse(r => r.url().includes(`/Items/${intro}/PreviewItemType`))
            await jf.play(page, movie, { pause: false })
            expect((await introType).status()).toBe(200)
            expect(await (await introType).json()).toBe('Intro')
            await expectNoPreviewButton(page)

            await expect.poll(() => jf.nowPlaying(page), { message: 'movie after the intro', timeout: 45_000 }).toBe(movie)
            await openPreview(page)
            await expect(isSelected(page, movie)).toBeAttached()
        })
    })
})
