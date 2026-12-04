import { type Locator, type Page } from '@playwright/test'
import { collectionMovie, longShowEpisode, testShowEpisode, versionMovie } from '../lib/media'
import {
    failRequests, groupEntries, holdRequests, isSelected, letLateAnswerArrive, listedIds, listEntries, ListView,
    expectNoPreviewButton, openPreview, playButton, playedCount, popupTitle, progressBar, scrollList, showOsd, titleCount,
} from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

// Failed and slow server answers. 500s are mocked with page.route. The plugin logs those errors, each test lists the ones it expects.

const previewButton = (page: Page): Locator => page.locator('[data-type="video-osd"]:not(.hide) #popupPreviewButton')

async function clickPreviewButton(page: Page): Promise<void> {
    await showOsd(page)
    await expect(previewButton(page)).toBeVisible()
    await showOsd(page)
    await previewButton(page).click()
}

const pathEndsWith = (suffix: string) => (url: URL): boolean => url.pathname.endsWith(suffix)
const failed = (page: Page, suffix: string) => page.waitForResponse(r => new URL(r.url()).pathname.endsWith(suffix) && r.status() === 500)

/** Group items request with that start index. */
const groupPage = (startIndex: number, groupId?: string) => (url: URL): boolean =>
    /\/Groups\/[^/]+\/Items$/.test(url.pathname)
    && (!groupId || url.pathname.includes(`/Groups/${groupId}/`))
    && url.searchParams.get('startIndex') === String(startIndex)

const spinner = (page: Page): Locator => page.locator('#popupContentContainer .previewScrollSpinner')
const groupIds = (page: Page): Locator => page.locator('#popupContentContainer [id^="group-"]')
const openGroupList = (page: Page): Promise<void> => page.locator('#previewPopup .previewPopupTitle').click()

test.describe('PreviewData fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't (preload preview data|open preview popup)/] })

    test('popup removed, the next click works', async ({ page, jf }) => {
        const recover = await failRequests(page, pathEndsWith('/PreviewData'))
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))

        const clickFailed = failed(page, '/PreviewData')
        await clickPreviewButton(page)
        await clickFailed
        await expect(page.locator('#previewPopup')).toHaveCount(0)

        recover()
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 1')
    })
})

test.describe('PreviewItemType fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't preload preview data/] })

    test('no button, the next entry gets one', async ({ page, jf }) => {
        const [first, second] = await Promise.all([testShowEpisode(1, 2), testShowEpisode(1, 3)].map(p => jf.itemId(p)))
        await failRequests(page, pathEndsWith(`/Items/${first}/PreviewItemType`))
        await page.goto('/web/')
        const typeFailed = failed(page, `/Items/${first}/PreviewItemType`)
        await jf.play(page, [first, second])
        await typeFailed
        await expectNoPreviewButton(page)

        await jf.next(page)
        await openPreview(page)
        await expect(isSelected(page, second)).toBeAttached()
    })
})

test.describe('next page fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load next page/] })

    test('spinner gone, scrolling again retries', async ({ page, jf }) => {
        let requests = 0
        await page.route(groupPage(20), async route => {
            if (requests++ === 0) await route.fulfill({ status: 500, body: 'e2e: failed on purpose' })
            else await route.continue()
        })
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(longShowEpisode(1)))
        await openPreview(page)
        await expect(listEntries(page)).toHaveCount(20)

        const pageFailed = page.waitForResponse(r => groupPage(20)(new URL(r.url())) && r.status() === 500)
        await scrollList(page, 'end')
        await pageFailed
        await expect(spinner(page)).toHaveCount(0)
        await expect(listEntries(page)).toHaveCount(20)

        await scrollList(page, 'start')
        await scrollList(page, 'end')
        await expect(listEntries(page)).toHaveCount(25)
    })
})

test.describe('previous page fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load previous page/] })

    // From 1x25 the first window holds 11–25. The previous page loads right away on open.
    test('spinner gone, scrolling again retries', async ({ page, jf }) => {
        let requests = 0
        await page.route(groupPage(0), async route => {
            if (requests++ === 0) await route.fulfill({ status: 500, body: 'e2e: failed on purpose' })
            else await route.continue()
        })
        await page.goto('/web/')
        const playing = await jf.itemId(longShowEpisode(25))
        await jf.play(page, playing)
        const pageFailed = page.waitForResponse(r => groupPage(0)(new URL(r.url())) && r.status() === 500)
        await openPreview(page)
        await pageFailed
        await expect(spinner(page)).toHaveCount(0)
        await expect(listEntries(page)).toHaveCount(15)
        await expect(isSelected(page, playing)).toBeAttached()

        await scrollList(page, 'start')
        await expect(listEntries(page)).toHaveCount(25)
    })
})

test.describe('group switch fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load items for group/] })

    test('empty list, the group list still works', async ({ page, jf }) => {
        await page.goto('/web/')
        const playing = await jf.itemId(testShowEpisode(1, 4))
        await jf.play(page, playing)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Season 1')

        // Season 1 is loaded already. Switching back to it sends no request.
        const recover = await failRequests(page, url => /\/Groups\/[^/]+\/Items$/.test(url.pathname))
        await openGroupList(page)
        const loadFailed = page.waitForResponse(r => /\/Groups\/[^/]+\/Items/.test(r.url()) && r.status() === 500)
        await groupEntries(page).filter({ hasText: 'Season 2' }).click()
        await loadFailed
        await expect(popupTitle(page)).toHaveText('Season 2')
        await expect(listEntries(page)).toHaveCount(0)

        await openGroupList(page)
        await groupEntries(page).filter({ hasText: 'Season 1' }).click()
        await expect(isSelected(page, playing)).toBeAttached()

        recover()
        await openGroupList(page)
        await groupEntries(page).filter({ hasText: 'Season 2' }).click()
        expect((await jf.names(await listedIds(page))).sort()).toEqual([
            'Episode 0x02', 'Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04', 'Episode 2x05',
        ])
    })
})

test.describe('PluginSettings fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load plugin settings/] })

    test('the frontend defaults apply', async ({ page, jf, pluginConfig }) => {
        // Defaults: popup closes, Normal view. The server's values would keep the popup open and show ▶ in the title row.
        await pluginConfig.set({ AutoClosePreview: false, ListView: ListView.Minimal })
        await failRequests(page, pathEndsWith('/PluginSettings'))
        await page.goto('/web/')
        const next = await jf.itemId(testShowEpisode(1, 3))
        await jf.play(page, await jf.itemId(testShowEpisode(1, 2)))
        await openPreview(page)

        await expect(page.locator(`.previewItemEntry[data-id="${next}"].previewListItem-sideBySide`)).toBeAttached()
        await expect(playButton(page, next)).toHaveCount(0)
        await page.locator(`.previewItemEntry[data-id="${next}"] .previewCardOverlay`).hover()
        await page.locator(`.previewItemEntry[data-id="${next}"] .previewStartButton`).click()
        await expect(page.locator('#previewPopup')).toHaveCount(0)
        await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(next)
    })
})

test.describe('ServerSettings fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load server settings/] })

    test('played from 90 %, the frontend default', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
        const serverConfig = await jf.api<Record<string, unknown>>('GET', '/System/Configuration')
        await jf.api('POST', '/System/Configuration', { ...serverConfig, MaxResumePct: 50 })
        try {
            await failRequests(page, pathEndsWith('/ServerSettings'))
            const playing = await jf.itemId(testShowEpisode(2, 5))
            await jf.setPlayed(playing, false)
            await page.goto('/web/')
            await jf.play(page, playing)
            await openPreview(page)
            const before = await playedCount(titleCount(page), 6)

            // Past the server's 50 %, below 90 %.
            await jf.seek(page, 40)
            await expect(progressBar(page, playing)).toHaveAttribute('style', /width:\s*6[67]\./)
            await expect(titleCount(page)).toHaveText(`${before}/6 watched`)

            await jf.seek(page, 57)
            await expect(titleCount(page)).toHaveText(`${before + 1}/6 watched`)
        } finally {
            await jf.api('POST', '/System/Configuration', serverConfig)
        }
    })
})

test.describe('ContainingCollections fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load Collections\/Playlists containing this movie/] })

    test('own group stays, no spinner left', async ({ page, jf }) => {
        await failRequests(page, pathEndsWith('/ContainingCollections'))
        await page.goto('/web/')
        await jf.play(page, await jf.itemId(collectionMovie('C')))
        const searchFailed = failed(page, '/ContainingCollections')
        await openPreview(page)
        await searchFailed

        await openGroupList(page)
        await expect(spinner(page)).toHaveCount(0)
        await expect(groupIds(page).locator('.actionSheetItemText')).toHaveText(['Search Collections/Playlists'])
    })
})

test.describe('WatchedCount fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't (preload preview data|load watched count)/] })

    test('counts stay unknown, the list works', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
        await failRequests(page, pathEndsWith('/WatchedCount'))
        await page.goto('/web/')
        const playing = await jf.itemId(testShowEpisode(1, 4))
        await jf.play(page, playing)
        await openPreview(page)
        await expect(isSelected(page, playing)).toBeAttached()
        await expect(titleCount(page)).toHaveText(',,,')

        await openGroupList(page)
        await expect(groupIds(page)).toHaveCount(3)
        await letLateAnswerArrive(page)
        await expect(groupIds(page).locator('.previewGroupWatchedCountText')).toHaveText([',,,', ',,,', ',,,'])

        await groupEntries(page).filter({ hasText: 'Season 2' }).click()
        await expect(popupTitle(page)).toHaveText('Season 2')
        await expect(listEntries(page)).toHaveCount(6)
    })
})

test.describe('Versions fails', () => {
    test.use({ allowedPluginErrors: [/Couldn't load the versions of item/] })

    test('select removed, ▶ still starts the entry', { tag: minimalView }, async ({ page, jf, playQueue }) => {
        await playQueue.enable()
        await failRequests(page, pathEndsWith('/Versions'))
        const [a, b, movie] = await Promise.all([collectionMovie('A'), collectionMovie('B'), versionMovie].map(p => jf.itemId(p)))
        await page.goto('/web/')
        await jf.play(page, [a, b, movie])
        await jf.next(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Play Queue')

        const versionsFailed = failed(page, `/Items/${movie}/Versions`)
        await page.locator(`.previewItemEntry[data-id="${movie}"] .previewItemContainer`).click()
        await versionsFailed
        await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow`)).toHaveCount(0)

        await playButton(page, movie).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    })
})

test('click before the preload finished: spinner, then the list, one PreviewData request', async ({ page, jf }) => {
    const previewData: string[] = []
    page.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/PreviewData')) previewData.push(request.url())
    })
    const release = await holdRequests(page, pathEndsWith('/PreviewData'))
    await page.goto('/web/')
    const preloadSent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/PreviewData'))
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await preloadSent

    await clickPreviewButton(page)
    await expect(spinner(page)).toBeVisible()
    release()
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(spinner(page)).toHaveCount(0)
    expect(previewData).toHaveLength(1)
})

// The second click lands on the popup's backdrop, which closes it while it loads.
test('double click on the button: no second or stray popup', async ({ page, jf }) => {
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await showOsd(page)
    await expect(previewButton(page)).toBeVisible()
    await showOsd(page)
    await previewButton(page).dblclick()
    await letLateAnswerArrive(page)

    const popups = await page.locator('#previewPopup').count()
    expect(popups).toBeLessThanOrEqual(1)
    if (popups) {
        await expect(popupTitle(page)).toHaveText('Season 1')
        await page.mouse.click(10, 10)
    }
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    await openPreview(page)
    await expect(page.locator('#previewPopup')).toHaveCount(1)
    await expect(popupTitle(page)).toHaveText('Season 1')
})

test('late next page after going back to the group list: dropped', async ({ page, jf }) => {
    const release = await holdRequests(page, groupPage(20))
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(1)))
    await openPreview(page)
    await expect(listEntries(page)).toHaveCount(20)

    const requested = page.waitForRequest(request => groupPage(20)(new URL(request.url())))
    await scrollList(page, 'end')
    await requested
    await openGroupList(page)
    await expect(groupIds(page)).toHaveCount(1)

    release()
    await letLateAnswerArrive(page)
    await expect(page.locator('#popupContentContainer .previewItemEntry')).toHaveCount(0)
    await expect(groupIds(page)).toHaveCount(1)
})

test('late next page after switching the group: stays out of the new group', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 2 })
    const playing = await jf.itemId(testShowEpisode(1, 1))
    const { Items: [{ SeasonId: seasonOne }] } = await jf.api<{ Items: { SeasonId: string }[] }>('GET',
        `/Items?userId=${jf.provision.userId}&ids=${playing}&fields=SeasonId`)
    // Window from 1x01: the first two pages.
    const release = await holdRequests(page, groupPage(4, seasonOne))
    await page.goto('/web/')
    await jf.play(page, playing)
    const requested = page.waitForRequest(request => groupPage(4, seasonOne)(new URL(request.url())))
    await openPreview(page)
    await scrollList(page, 'end')
    await requested

    await openGroupList(page)
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(listEntries(page).first()).toBeAttached()

    release()
    await letLateAnswerArrive(page)
    for (const name of await jf.names(await listedIds(page)))
        expect(name).toMatch(/^Episode (2x\d\d|0x02)$/)
})

test.describe('slow collection search', () => {
    const searchFor = (itemId: string) => pathEndsWith(`/Items/${itemId}/ContainingCollections`)

    test('title click during the search: spinner, then all groups', async ({ page, jf }) => {
        const movie = await jf.itemId(collectionMovie('C'))
        const release = await holdRequests(page, searchFor(movie))
        await page.goto('/web/')
        await jf.play(page, movie)
        await openPreview(page)

        await openGroupList(page)
        await expect(spinner(page)).toBeVisible()
        await expect(groupIds(page)).toHaveCount(1)
        release()
        await expect(groupIds(page)).toHaveCount(3)
        await expect(spinner(page)).toHaveCount(0)
    })

    test('a group picked during the search stays', async ({ page, jf }) => {
        const movie = await jf.itemId(collectionMovie('C'))
        const release = await holdRequests(page, searchFor(movie))
        await page.goto('/web/')
        await jf.play(page, movie)
        await openPreview(page)

        await openGroupList(page)
        await expect(spinner(page)).toBeVisible()
        await groupEntries(page).filter({ hasText: 'Search Collections/Playlists' }).click()
        await expect(isSelected(page, movie)).toBeAttached()

        release()
        await letLateAnswerArrive(page)
        await expect(isSelected(page, movie)).toBeAttached()
        await expect(groupIds(page)).toHaveCount(0)
        await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    })

    test('the playing item changes during the search: its result is dropped', async ({ page, jf }) => {
        const [c, b] = await Promise.all([collectionMovie('C'), collectionMovie('B')].map(p => jf.itemId(p)))
        const release = await holdRequests(page, searchFor(c))
        await page.goto('/web/')
        await jf.play(page, [c, b])
        await openPreview(page)

        await openGroupList(page)
        await expect(spinner(page)).toBeVisible()
        await jf.next(page)
        expect(await jf.nowPlaying(page)).toBe(b)

        release()
        await letLateAnswerArrive(page)
        await expect(spinner(page)).toHaveCount(0)
        await expect(groupIds(page)).toHaveCount(1)
    })
})
