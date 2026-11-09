import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { collectionMovie, flatShowEpisode, longShowEpisode, partMovie, testShowEpisode } from '../lib/media'
import {
    description, groupEntries, holdRequests, isSelected, letLateAnswerArrive, listedIds, listEntries, openPreview, playButton, popupTitle, reloadWebClient, scrollList,
    showOsd, titleCount,
} from '../lib/player'
import { expect, type PluginConfig, test } from '../lib/test'

test.beforeEach(async ({ page }) => {
    await page.goto('/web/')
})

test('OSD button opens the current season, playing episode selected', async ({ page, jf }, testInfo) => {
    const playing = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, playing)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, playing)).toBeAttached()
    // Order is covered by the specials test below.
    expect((await jf.names(await listedIds(page))).sort()).toEqual([
        'Episode 0x01', 'Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 1x04',
        'Episode 1x05', 'Episode 1x06', 'Episode 1x07', 'Episode 1x08',
    ])

    await page.screenshot({ path: testInfo.outputPath('season-1.png') })
})

test('title click lists the seasons, picking one shows its episodes', async ({ page, jf }, testInfo) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)

    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Specials', 'Season 1', 'Season 2'])
    await page.screenshot({ path: testInfo.outputPath('seasons.png') })

    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
    expect((await jf.names(await listedIds(page))).sort()).toEqual([
        'Episode 0x02', 'Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04', 'Episode 2x05',
    ])
    await page.screenshot({ path: testInfo.outputPath('season-2.png') })
})

// Seasons without a folder have no path, so LocationType is Virtual. They are real. Only IsVirtualItem tells them from placeholders.
// A filter on LocationType would hide the playing season: popup without an active group.
test('show without season folders: playing season lists, all seasons switchable', async ({ page, jf }) => {
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    await jf.play(page, playing)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(isSelected(page, playing)).toBeAttached()
    expect(await jf.names(await listedIds(page))).toEqual(['Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04'])

    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Season 1', 'Season 2'])
    await groupEntries(page).filter({ hasText: 'Season 1' }).click()
    await expect(popupTitle(page)).toHaveText('Season 1')
    expect(await jf.names(await listedIds(page))).toEqual(['Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 1x04'])
})

test('season picked from the group list: the playing entry is in view', async ({ page, jf }) => {
    const playing = await jf.itemId(longShowEpisode(25))
    await jf.play(page, playing)
    await openPreview(page)
    const entry = page.locator(`.previewItemEntry[data-id="${playing}"]`)
    await expect(entry).toBeInViewport()

    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Season 1' }).click()
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, playing)).toBeAttached()
    await expect(entry).toBeInViewport()
})

test('play button on an entry plays it in the same session', async ({ page, jf }) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    const next = await jf.itemId(testShowEpisode(1, 5))
    await openPreview(page)

    // ▶ in the entry's title row. The play overlay on the thumbnail only shows on real hover.
    await page.locator(`.previewItemEntry[data-id="${next}"] .previewPlayButton`).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(next)
})

// Page size 10. The first window spans the active page plus one page on each side.
test('long season: first window from the start, next page on scroll down', async ({ page, jf }) => {
    const first = await jf.itemId(longShowEpisode(1))
    await jf.play(page, first)
    await openPreview(page)

    await expect(listEntries(page)).toHaveCount(20)
    await scrollList(page, 'end')
    await expect(listEntries(page)).toHaveCount(25)
    expect(await jf.names(await listedIds(page))).toEqual(
        Array.from({ length: 25 }, (_, i) => `Episode 1x${String(i + 1).padStart(2, '0')}`))
})

test('long season: window around the end, earlier page loads, playing episode stays in view', async ({ page, jf }) => {
    const last = await jf.itemId(longShowEpisode(25))
    await jf.play(page, last)
    await openPreview(page)

    // The first window holds 11–25. The scroll check runs once before the list scrolls to the playing entry,
    // sees the list at its top and loads 1–10 right away.
    await expect(listEntries(page)).toHaveCount(25)
    await expect(isSelected(page, last)).toBeInViewport()
    expect(await jf.names(await listedIds(page))).toEqual(
        Array.from({ length: 25 }, (_, i) => `Episode 1x${String(i + 1).padStart(2, '0')}`))
})

const seasonOneInAiredOrder = [
    'Episode 1x01', 'Episode 1x02', 'Episode 1x03', 'Episode 0x01', 'Episode 1x04',
    'Episode 1x05', 'Episode 1x06', 'Episode 1x07', 'Episode 1x08',
]

test('specials sit where they air (airsbefore), like in Jellyfin', async ({ page, jf }, testInfo) => {
    const playing = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, playing)
    await openPreview(page)
    expect(await jf.names(await listedIds(page))).toEqual(seasonOneInAiredOrder)
    await expect(isSelected(page, playing)).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('season-1-special.png') })

    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
    expect(await jf.names(await listedIds(page))).toEqual([
        'Episode 0x02', 'Episode 2x01', 'Episode 2x02', 'Episode 2x03', 'Episode 2x04', 'Episode 2x05',
    ])
})

test('specials keep their place across pages, playing episode selected', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 3 })
    await reloadWebClient(page)
    const playing = await jf.itemId(testShowEpisode(1, 6))
    await jf.play(page, playing)
    await openPreview(page)
    await expect(isSelected(page, playing)).toBeAttached()

    // First window: pages 2 and 3. Page 1 gets prepended.
    await scrollList(page, 'start')
    await expect(listEntries(page)).toHaveCount(seasonOneInAiredOrder.length)
    expect(await jf.names(await listedIds(page))).toEqual(seasonOneInAiredOrder)
    await expect(isSelected(page, playing)).toBeAttached()
})

// Count mode, read after the frontend loaded the settings.
async function useCountMode(page: Page, pluginConfig: PluginConfig): Promise<void> {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    await reloadWebClient(page)
}

const openGroupList = (page: Page): Promise<void> => page.locator('#previewPopup .previewPopupTitle h1').click()
const closePopup = async (page: Page): Promise<void> => {
    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
}

async function seasonId(jf: Jellyfin, episodeId: string): Promise<string> {
    const { Items: [{ SeasonId }] } = await jf.api<{ Items: { SeasonId: string }[] }>('GET', `/Items?userId=${jf.provision.userId}&ids=${episodeId}&fields=SeasonId`)
    return SeasonId
}

/** Answers the group items request with these fields changed per item id. */
async function patchGroupItems(page: Page, patches: Record<string, object>): Promise<void> {
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string }) => ({ ...item, ...patches[item.Id] }))
        await route.fulfill({ response, json: body })
    })
}

test('▶ on an entry of another season: reopen shows that season with its count, entry selected', async ({ page, jf, pluginConfig }) => {
    await useCountMode(page, pluginConfig)
    const started = await jf.itemId(testShowEpisode(2, 2))
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await openGroupList(page)
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await playButton(page, started).click()
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(started)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(isSelected(page, started)).toBeAttached()
    await expect(titleCount(page)).toHaveText(/^\d\/6 watched$/)
})

test('switch season, close, reopen: back on the playing season', async ({ page, jf }) => {
    const playing = await jf.itemId(testShowEpisode(1, 4))
    await jf.play(page, playing)
    await openPreview(page)
    await openGroupList(page)
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
    await closePopup(page)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, playing)).toBeAttached()
})

test('special played directly: Specials, selected', async ({ page, jf }) => {
    const special = await jf.itemId(testShowEpisode(0, 1))
    await jf.play(page, special)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Specials')
    await expect(isSelected(page, special)).toBeAttached()
})

// Series order: 1x03, 0x01, 1x04. Season 1 holds 0x01 and is loaded already.
test('next from 1x03 to the special 0x01: stays in Season 1, special selected', async ({ page, jf }) => {
    const special = await jf.itemId(testShowEpisode(0, 1))
    await jf.play(page, await jf.itemId(testShowEpisode(1, 3)))
    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(special)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, special)).toBeAttached()
})

// Series order: 1x08, 0x02, 2x01. Neither loaded group holds the next entry, so the server decides: its own season.
test('next across seasons: 1x08, then the special 0x02 in Specials, then 2x01 in Season 2', async ({ page, jf }) => {
    const [special, nextSeason] = await Promise.all([testShowEpisode(0, 2), testShowEpisode(2, 1)].map(p => jf.itemId(p)))
    await jf.play(page, await jf.itemId(testShowEpisode(1, 8)))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await closePopup(page)

    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(special)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Specials')
    await expect(isSelected(page, special)).toBeAttached()
    await closePopup(page)

    await jf.next(page)
    expect(await jf.nowPlaying(page)).toBe(nextSeason)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(isSelected(page, nextSeason)).toBeAttached()
})

test('reopen after paging: same entries, no duplicates, paging goes on both ways', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 3 })
    await reloadWebClient(page)
    const playing = await jf.itemId(longShowEpisode(13))
    await jf.play(page, playing)
    await openPreview(page)
    await expect(isSelected(page, playing)).toBeAttached()
    await scrollList(page, 'end')
    await letLateAnswerArrive(page)
    const beforeClose = await listedIds(page)
    expect(beforeClose.length).toBeLessThan(25)
    await closePopup(page)

    await openPreview(page)
    await expect(isSelected(page, playing)).toBeAttached()
    await letLateAnswerArrive(page)
    // On open the scroll check sees the list at its top and loads the page before. The cached entries follow in order.
    const reopened = await listedIds(page)
    expect(new Set(reopened).size).toBe(reopened.length)
    const start = reopened.indexOf(beforeClose[0])
    expect(reopened.slice(start, start + beforeClose.length)).toEqual(beforeClose)

    // A page of 3 per scroll, in each direction.
    for (let i = 0; i < 12 && await listEntries(page).count() < 25; i++) {
        await scrollList(page, 'end')
        await scrollList(page, 'start')
        await page.waitForTimeout(300)
    }
    expect(await jf.names(await listedIds(page))).toEqual(
        Array.from({ length: 25 }, (_, i) => `Episode 1x${String(i + 1).padStart(2, '0')}`))
})

test('groups cached for 5 minutes: reopen after that loads them again', async ({ page, jf }) => {
    await page.clock.install()
    await reloadWebClient(page)
    const previewData: string[] = []
    page.on('request', request => {
        if (request.url().includes('/PreviewData')) previewData.push(request.url())
    })
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await closePopup(page)
    await openPreview(page)
    await closePopup(page)
    // The preload, then the cache.
    expect(previewData).toHaveLength(1)

    await page.clock.fastForward('05:01')
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    expect(previewData).toHaveLength(2)
})

test('group list: check mark on the current group, follows a switch', async ({ page, jf }) => {
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    const checked = (): Promise<string[]> => groupEntries(page).filter({ has: page.locator('.material-icons.check') })
        .locator('.actionSheetItemText').allTextContents()

    await openGroupList(page)
    await expect(groupEntries(page)).toHaveCount(3)
    expect(await checked()).toEqual(['Season 1'])
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')

    await openGroupList(page)
    await expect(groupEntries(page)).toHaveCount(3)
    expect(await checked()).toEqual(['Season 2'])
})

test('group list: a count shows ",,," until it loads', async ({ page, jf, pluginConfig }) => {
    await useCountMode(page, pluginConfig)
    const playing = await jf.itemId(testShowEpisode(1, 4))
    const seasonTwo = await seasonId(jf, await jf.itemId(testShowEpisode(2, 1)))
    const release = await holdRequests(page, url => url.pathname.endsWith(`/Groups/${seasonTwo}/WatchedCount`))
    await jf.play(page, playing)
    await openPreview(page)

    await openGroupList(page)
    const count = groupEntries(page).filter({ hasText: 'Season 2' }).locator('.previewGroupWatchedCountText')
    await expect(count).toHaveText(',,,')
    release()
    await expect(count).toHaveText(/^\d\/6 watched$/)
})

test('entry numbers: the special keeps its own, a multi-episode file shows a range (mock)', async ({ page, jf }) => {
    const first = await jf.itemId(testShowEpisode(1, 1))
    await patchGroupItems(page, { [first]: { IndexNumberEnd: 2 } })
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await expect(listEntries(page)).toHaveCount(9)
    const numbers = await listEntries(page).evaluateAll(entries =>
        entries.map(entry => entry.querySelector('.previewItemTitle > span')?.textContent ?? ''))
    expect(numbers).toEqual(['1-2', '2', '3', '1', '4', '5', '6', '7', '8'])
})

test('details row (mock): date, runtime, star rating, critic rating fresh and rotten', async ({ page, jf }) => {
    const [playing, rotten] = await Promise.all([testShowEpisode(1, 4), testShowEpisode(1, 5)].map(p => jf.itemId(p)))
    await patchGroupItems(page, {
        [playing]: { PremiereDate: '2020-01-15T12:00:00.0000000Z', CommunityRating: 7.4, CriticRating: 75 },
        [rotten]: { CriticRating: 40 },
    })
    await jf.play(page, playing)
    await openPreview(page)

    const details = page.locator(`.previewItemEntry[data-id="${playing}"] .previewItemDetails`)
    const date = await page.evaluate(() => new Date('2020-01-15T12:00:00Z').toLocaleDateString(navigator.languages[0]))
    await expect(details.locator('.mediaInfoItem').first()).toHaveText(date)
    await expect(details).toContainText('1m')
    await expect(details.locator('.starRatingContainer')).toHaveText('7.4')
    await expect(details.locator('.mediaInfoCriticRating')).toHaveText('75')
    await expect(details.locator('.mediaInfoCriticRating')).toHaveClass(/mediaInfoCriticRatingFresh/)
    await expect(page.locator(`.previewItemEntry[data-id="${rotten}"] .previewItemDetails .mediaInfoCriticRating`)).toHaveClass(/mediaInfoCriticRatingRotten/)
})

/** Image responses of the popup's thumbnails. Hidden entries load none, ExpandAllItems shows all. */
function thumbnailResponses(page: Page): { url: string, status: number }[] {
    const responses: { url: string, status: number }[] = []
    page.on('response', response => {
        if (/\/Items\/[^/]+\/Images\/Primary/.test(response.url())) responses.push({ url: response.url(), status: response.status() })
    })
    return responses
}

test('thumbnails of a season load', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ExpandAllItems: true })
    await reloadWebClient(page)
    const responses = thumbnailResponses(page)
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await expect(listEntries(page)).toHaveCount(9)
    const ids = await listedIds(page)

    await expect.poll(() => ids.filter(id => responses.some(r => r.url.includes(`/Items/${id}/Images/`))).length,
        { message: 'thumbnails requested' }).toBe(9)
    expect(responses.filter(r => r.status !== 200)).toEqual([])
})

test('thumbnails of a queue with an additional part load', async ({ page, jf, pluginConfig, playQueue }) => {
    await playQueue.enable()
    await pluginConfig.set({ ExpandAllItems: true })
    await reloadWebClient(page)
    const responses = thumbnailResponses(page)
    const queue = await Promise.all([collectionMovie('A'), partMovie, collectionMovie('B')].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await expect(listEntries(page)).toHaveCount(4)

    await expect.poll(() => responses.length, { message: 'thumbnails requested' }).toBeGreaterThanOrEqual(4)
    expect(responses.filter(r => r.status !== 200)).toEqual([])
})

test('clicks in the list: description keeps the entry open, an open entry stays open, a clicked entry scrolls to the top', async ({ page, jf }) => {
    const playing = await jf.itemId(longShowEpisode(1))
    const other = await jf.itemId(longShowEpisode(5))
    await patchGroupItems(page, { [playing]: { Description: 'A plot.' } })
    await jf.play(page, playing)
    await openPreview(page)
    const content = (id: string) => page.locator(`.previewItemEntry[data-id="${id}"] .previewListItemContent`)
    await expect(content(playing)).toBeVisible()

    await description(page, playing).click({ position: { x: 5, y: 5 } })
    await expect(content(playing)).toBeVisible()
    await page.locator(`.previewItemEntry[data-id="${playing}"] .previewItemContainer`).click()
    await expect(content(playing)).toBeVisible()

    await page.locator(`.previewItemEntry[data-id="${other}"] .previewItemContainer`).click()
    await expect(content(other)).toBeVisible()
    await expect(content(playing)).toBeHidden()
    await expect.poll(async () => {
        const list = (await page.locator('#popupContentContainer').boundingBox())!
        const entry = (await page.locator(`.previewItemEntry[data-id="${other}"]`).boundingBox())!
        return Math.abs(entry.y - list.y)
    }, { message: 'entry at the top of the list' }).toBeLessThan(3)
})

test('"Show more" (mock): only on overflow, toggles, entry stays open, resets after reopen', async ({ page, jf }) => {
    const [playing, other] = await Promise.all([testShowEpisode(1, 4), testShowEpisode(1, 5)].map(p => jf.itemId(p)))
    await patchGroupItems(page, { [playing]: { Description: 'A long plot. '.repeat(80) }, [other]: { Description: 'Short.' } })
    await jf.play(page, playing)
    await openPreview(page)
    const more = page.locator(`.previewItemEntry[data-id="${playing}"] .previewItemReadMoreButton`)
    const text = description(page, playing)

    await expect(more).toBeVisible()
    await expect(more).toHaveText('Show more')
    await more.click()
    await expect(more).toHaveText('Show less')
    await expect(text).toHaveClass(/\bexpanded\b/)
    await expect(page.locator(`.previewItemEntry[data-id="${playing}"] .previewListItemContent`)).toBeVisible()
    await more.click()
    await expect(more).toHaveText('Show more')
    await more.click()
    await expect(more).toHaveText('Show less')

    await page.locator(`.previewItemEntry[data-id="${other}"] .previewItemContainer`).click()
    await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewItemReadMoreButton`)).toBeHidden()

    await closePopup(page)
    await openPreview(page)
    await expect(more).toHaveText('Show more')
    await expect(text).not.toHaveClass(/\bexpanded\b/)
})

test('a backdrop click closes the popup, clicks on the title, groups and entries do not', async ({ page, jf }) => {
    const other = await jf.itemId(testShowEpisode(1, 5))
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    const popup = page.locator('#popupFocusContainer')

    await page.locator(`.previewItemEntry[data-id="${other}"] .previewItemContainer`).click()
    await expect(popup).toBeVisible()
    await openGroupList(page)
    await expect(popup).toBeVisible()
    await groupEntries(page).filter({ hasText: 'Season 1' }).click()
    await expect(popup).toBeVisible()

    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
})

test('long group name (mock): cut with an ellipsis, full name as tooltip, in title and group list', async ({ page, jf }) => {
    const longName = 'Season 1 with a very long name' + ', and more words'.repeat(8)
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/[^/]+\/Items\/[^/]+\/PreviewData/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Groups = body.Groups.map((group: { GroupName: string }) => group.GroupName === 'Season 1' ? { ...group, GroupName: longName } : group)
        await route.fulfill({ response, json: body })
    })
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)

    const cut = (locator: Locator): Promise<boolean> => locator.evaluate(element =>
        element.scrollWidth > element.clientWidth && getComputedStyle(element).textOverflow === 'ellipsis')
    const title = page.locator('#previewPopup .previewPopupTitle h1')
    await expect(title).toHaveText(longName)
    await expect(title).toHaveAttribute('title', longName)
    expect(await cut(title), 'title cut').toBe(true)

    await openGroupList(page)
    const groupName = groupEntries(page).filter({ hasText: 'Season 1' }).locator('.actionSheetItemText')
    await expect(groupName).toHaveAttribute('title', longName)
    expect(await cut(groupName), 'group name cut').toBe(true)
})

test('the button sits right after the rating button, one button after several next entries', async ({ page, jf }) => {
    const queue = await Promise.all([testShowEpisode(1, 2), testShowEpisode(1, 3), testShowEpisode(1, 4)].map(p => jf.itemId(p)))
    await jf.play(page, queue)
    const placement = async (): Promise<{ buttons: number, afterRating: boolean }> => {
        await showOsd(page)
        await expect(page.locator('[data-type="video-osd"]:not(.hide) #popupPreviewButton')).toBeVisible()
        return page.evaluate(() => {
            const button = document.querySelector('[data-type="video-osd"]:not(.hide) #popupPreviewButton')!
            return {
                buttons: document.querySelectorAll('#popupPreviewButton').length,
                afterRating: !!button.previousElementSibling?.classList.contains('btnUserRating'),
            }
        })
    }
    expect(await placement()).toEqual({ buttons: 1, afterRating: true })
    await jf.next(page)
    await jf.next(page)
    expect(await placement()).toEqual({ buttons: 1, afterRating: true })
    await openPreview(page)
    await expect(isSelected(page, queue[2])).toBeAttached()
})
