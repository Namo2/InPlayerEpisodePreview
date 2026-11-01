import { type Page } from '@playwright/test'
import { authFile, type Jellyfin, type UserClient } from '../lib/jellyfin'
import { collectionMovie, flatShowEpisode, longShowEpisode, sharedMovie, testShowEpisode } from '../lib/media'
import { expectNoScriptRan, expectPlaying, groupEntries, logInThroughUi, openDetails, openPreview, popupTitle, scriptName, thumbnail } from '../lib/player'
import { expect, test } from '../lib/test'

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

test('Play Queue group of another user: refused', async ({ page, jf, asUser }) => {
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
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
})
