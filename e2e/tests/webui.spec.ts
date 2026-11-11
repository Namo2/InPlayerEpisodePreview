import { type Page } from '@playwright/test'
import { Jellyfin, videoState } from '../lib/jellyfin'
import { collectionMovie, homeVideo, longShowEpisode, testShowEpisode } from '../lib/media'
import { expectPlaying, isSelected, listedIds, listEntries, logInThroughUi, openDetails, openPreview, popupTitle, thumbnail } from '../lib/player'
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

test('collection details page, Play: collection is the group, first movie selected', async ({ page, jf }) => {
    await openDetails(page, jf.provision.collectionId)
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie A', 'Collection Movie B', 'Collection Movie C'])
    await expect(isSelected(page, await jf.itemId(collectionMovie('A')))).toBeAttached()
})

test('episode details page with a saved position, Play: resumes there, its season', async ({ page, jf }) => {
    const episode = await jf.itemId(testShowEpisode(2, 5))
    await jf.setPlayed(episode, false)
    await jf.setPosition(episode, 20)
    try {
        await openDetails(page, episode)
        // Play resumes when the item has a position. Replay starts from the beginning.
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)
        await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(19)

        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 2')
        await expect(isSelected(page, episode)).toBeAttached()
    } finally {
        await jf.setPosition(episode, 0)
    }
})

test('Continue Watching card on the home page: resumes there, its season', async ({ page, jf }) => {
    const episode = await jf.itemId(testShowEpisode(2, 4))
    await jf.setPlayed(episode, false)
    await jf.setPosition(episode, 20)
    try {
        await page.goto('/web/')
        // Continue Watching and Next Up both hold it. Both resume.
        const card = page.locator(`.card[data-id="${episode}"]:visible`).first()
        await expect(card).toBeVisible()
        await page.waitForLoadState('networkidle')
        await card.hover()
        await card.locator('.cardOverlayFab-primary').click()
        await expectPlaying(page)
        await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(19)

        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 2')
        await expect(isSelected(page, episode)).toBeAttached()
    } finally {
        await jf.setPosition(episode, 0)
    }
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

/** Opens the library of that type from the home page, through its card. */
async function openLibrary(page: Page, jf: Jellyfin, collectionType: string): Promise<void> {
    const { Items } = await jf.api<{ Items: { Id: string, CollectionType?: string }[] }>('GET', `/UserViews?userId=${jf.provision.userId}`)
    const view = Items.find(v => v.CollectionType === collectionType)!
    await page.goto('/web/')
    await page.locator(`.card[data-id="${view.Id}"]:visible`).click()
}

test('collections library, play button on the collection card: collection is the group', async ({ page, jf }) => {
    await openLibrary(page, jf, 'boxsets')
    const card = page.locator(`.card[data-id="${jf.provision.collectionId}"]:visible`)
    await expect(card).toBeVisible()
    await page.waitForLoadState('networkidle')
    await card.hover()
    await card.locator('.cardOverlayFab-primary').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Collection')
    await expect(isSelected(page, await jf.itemId(collectionMovie('A')))).toBeAttached()
})

// KefinTweaks (scripts/playlist.js) replaces the play button of playlist cards with a clone without data-action.
// Its click handler stops the event and starts the playlist entries itself.
test('playlist card whose play button lost its data-action: playlist is the group', async ({ page, jf }) => {
    const { Items } = await jf.api<{ Items: { Id: string }[] }>('GET', `/Playlists/${jf.provision.playlistId}/Items?userId=${jf.provision.userId}`)
    await openLibrary(page, jf, 'playlists')
    const card = page.locator(`.card[data-id="${jf.provision.playlistId}"]:visible`)
    await expect(card).toBeVisible()
    await page.waitForLoadState('networkidle')
    // Can reload the page, so before the click.
    await jf.ensureRemoteControl(page)
    await card.hover()
    const playButton = card.locator('.cardOverlayFab-primary')
    await playButton.evaluate((button: HTMLElement) => {
        const clone = button.cloneNode(true) as HTMLElement
        clone.removeAttribute('data-action')
        clone.addEventListener('click', event => {
            event.preventDefault()
            event.stopImmediatePropagation()
        })
        button.replaceWith(clone)
    })
    await playButton.click()
    await jf.play(page, Items.map(i => i.Id))

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, Items[0].Id)).toBeAttached()
})

// The card links to the details page with serverId after the id.
test('playlist reached through its card, then Play: playlist is the group', async ({ page, jf }) => {
    await openLibrary(page, jf, 'playlists')
    const card = page.locator(`.card[data-id="${jf.provision.playlistId}"]:visible`)
    await expect(card).toBeVisible()
    await page.waitForLoadState('networkidle')
    await card.locator('.cardText').first().click()
    await page.waitForURL(url => url.hash.includes(`id=${jf.provision.playlistId}`) && url.hash.includes('serverId='))
    await expect(page.locator('.btnPlay:visible').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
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

    // The menu's entries sit outside the card and have no data-action. The plugin remembers the card that opened it.
    for (const opener of ['menu button', 'right-click'] as const) {
        test(`by starting a member from the card menu on a library page, opened by ${opener}`, async ({ page, jf, server }) => {
            const member = await jf.itemId(collectionMovie('C'))
            const { Items } = await jf.api<{ Items: { Id: string, CollectionType?: string }[] }>('GET', `/UserViews?userId=${jf.provision.userId}`)
            const movies = Items.find(v => v.CollectionType === 'movies')!
            // Not through the home page: that clears the source by itself on 10.11 and 12.
            await page.goto(`/web/#/${server === '1010' ? 'movies.html' : 'movies'}?topParentId=${movies.Id}&collectionType=movies`)
            const card = page.locator(`.card[data-id="${member}"]:visible`)
            await expect(card).toBeVisible()
            await page.waitForLoadState('networkidle')
            await card.hover()
            if (opener === 'menu button')
                await card.locator('[data-action="menu"]').first().click()
            else
                await card.click({ button: 'right' })
            await page.locator('.actionSheetContent .actionSheetItemText', { hasText: /^Play$/ }).click()
            await expectPlaying(page)

            await openPreview(page)
            await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
            expect(await listedIds(page)).toEqual([member])
        })
    }

    // 10.10's home route doesn't clear the source (pinned below). The click on the card does, on all servers.
    test('by a play button on a home page card', async ({ page, jf }) => {
        const clip = await jf.itemId(homeVideo)
        await page.goto('/web/')
        const card = page.locator(`.card[data-id="${clip}"]:visible`).first()
        await expect(card).toBeVisible()
        await page.waitForLoadState('networkidle')
        await card.hover()
        await card.locator('.cardOverlayFab-primary').click()
        await expectPlaying(page)

        await openPreview(page)
        await expect(popupTitle(page)).not.toHaveText('Plugin Test Playlist')
        expect(await jf.names(await listedIds(page))).toEqual(['Clip 1', 'Clip 2'])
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

// The plugin sends the details page's id without a type lookup, the server checks the type.
// A lookup of the page's item after jellyfin-web's own stays pending until playback started.
test('playlist page, play while a lookup of the page item is pending: the playlist is the group', async ({ page, jf }) => {
    let lookups = 0
    let release = (): void => {}
    const released = new Promise<void>(resolve => { release = resolve })
    await page.route(new RegExp(`/Items/${jf.provision.playlistId}(\\?|$)`), async route => {
        if (++lookups > 1) await released
        await route.continue()
    })

    await page.goto(`/web/#/details?id=${jf.provision.playlistId}`)
    await expect(page.locator('.btnPlay:visible').first()).toBeVisible()
    // A remote PlayNow on the details page counts like Play on that page.
    const member = await jf.itemId(collectionMovie('C'))
    await jf.play(page, member)
    release()

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    await expect(isSelected(page, member)).toBeAttached()
})

/** Healthy server right at this URL. A server with another BaseUrl redirects /health or answers 404. */
async function answersAt(url: string): Promise<boolean> {
    const res = await fetch(`${url}/health`, { redirect: 'manual' }).catch(() => undefined)
    return res?.status === 200 && await res.text() === 'Healthy'
}

const restartTimeout = 240_000
// Right after the save the server redirects every path outside the new BaseUrl, but serves below it only after a restart.
// So the restart request must start with the new base. Jellyfin only knows /System/Restart.
const base = '/System'

/** Saves the BaseUrl, restarts the server, waits until it answers below it. Returns a client for that URL. */
async function setBaseUrl(jf: Jellyfin, origin: string): Promise<Jellyfin> {
    const network = await jf.api<Record<string, unknown>>('GET', '/System/Configuration/network')
    await jf.api('POST', '/System/Configuration/network', { ...network, BaseUrl: base })
    await jf.api('POST', '/System/Restart')
    await expect.poll(() => answersAt(origin + base), { message: `server below ${base}`, timeout: restartTimeout, intervals: [2000] }).toBe(true)
    return new Jellyfin(origin + base, jf.provision)
}

/** Back to no BaseUrl, from each state: saved and restarted, only saved, or nothing changed. */
async function clearBaseUrl(jf: Jellyfin, origin: string): Promise<void> {
    // Only saved: /System/... still reaches the routes at the root. Restarted: only below the base.
    const rootRoutes = async (): Promise<boolean> =>
        (await fetch(`${origin}/System/Info/Public`, { redirect: 'manual' }).catch(() => undefined))?.status === 200
    await expect.poll(async () => await answersAt(origin + base) || await rootRoutes(),
        { message: 'server answers', timeout: restartTimeout, intervals: [2000] }).toBe(true)
    const restarted = await answersAt(origin + base)
    const current = restarted ? new Jellyfin(origin + base, jf.provision) : jf
    const network = await current.api<Record<string, unknown>>('GET', '/System/Configuration/network')
    if (!network.BaseUrl) return
    await current.api('POST', '/System/Configuration/network', { ...network, BaseUrl: '' })
    if (!restarted) return
    await current.api('POST', '/System/Restart')
    await expect.poll(() => answersAt(origin), { message: 'server at the root', timeout: restartTimeout, intervals: [2000] }).toBe(true)
}

// Restarts the server twice. Last test of the run on purpose: if the restore fails, the tests after it fail too.
// The next run's jf-reset.sh brings the snapshot back either way.
test('BaseUrl set: script loads below it, button, popup and thumbnails work', async ({ browser, baseURL, jf }) => {
    test.setTimeout(10 * 60_000)
    const origin = baseURL!
    try {
        const below = await setBaseUrl(jf, origin)
        // A fresh login: the saved one holds the server address without the base.
        const context = await browser.newContext({ baseURL: origin + base, storageState: { cookies: [], origins: [] } })
        try {
            const page = await context.newPage()
            const errors: string[] = []
            page.on('console', message => {
                if (message.type() === 'error' && message.text().startsWith('[InPlayerEpisodePreview]')) errors.push(message.text())
            })
            await page.addInitScript(id => localStorage.setItem(`${id}-enableCinemaMode`, 'false'), jf.provision.userId)
            await page.goto(`${origin}${base}/web/`)
            await logInThroughUi(page, 'dev', 'dev')
            const script = page.locator('script[plugin="InPlayerEpisodePreview"]')
            await expect(script).toHaveAttribute('src', new RegExp(`^${base}/InPlayerPreview/ClientScript\\?v=`))

            const episode = await below.itemId(testShowEpisode(1, 4))
            await below.play(page, episode)
            await openPreview(page)
            await expect(popupTitle(page)).toHaveText('Season 1')
            await expect(isSelected(page, episode)).toBeAttached()
            // The plugin's image URL is relative to the page, so it keeps the base.
            const image = await thumbnail(page, episode).evaluate(card => getComputedStyle(card).backgroundImage.slice(5, -2))
            expect(new URL(image).pathname).toMatch(new RegExp(`^${base}/Items/${episode}/Images/Primary`))
            expect((await page.request.get(image)).status()).toBe(200)
            expect(errors, 'plugin errors in the browser').toEqual([])
            await page.evaluate(() => (window as any).Dashboard.logout()).catch(() => undefined)
        } finally {
            await context.close()
        }
    } finally {
        await clearBaseUrl(jf, origin)
    }
})
