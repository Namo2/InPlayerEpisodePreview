import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin, ticksPerSecond } from '../lib/jellyfin'
import { collectionMovie, partMovie, testShowEpisode } from '../lib/media'
import { groupEntries, listEntries, openPreview, playedCount, popupTitle, titleCount } from '../lib/player'
import { expect, test } from '../lib/test'

// Watched count badge in the popup title and the group list. Test Show: Season 1 has 9 entries, Season 2 has 6, each 60 s.
// State changes only in Season 2.

const Count = 0
const HoursMinutes = 1
const AllUnits = 2
const Percentage = 3

const minutes = (n: number): number => n * 60 * ticksPerSecond

interface Counts { played: number, total: number, playedMinutes: number, totalMinutes: number }

/** Answers WatchedCount with these numbers. Season groups get their count from there. */
async function mockWatchedCount(page: Page, countsFor: (groupId: string) => Counts): Promise<void> {
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/WatchedCount/, async route => {
        const groupId = new URL(route.request().url()).pathname.split('/').at(-2)!
        const counts = countsFor(groupId)
        await route.fulfill({
            json: {
                PlayedItemCount: counts.played,
                TotalItemCount: counts.total,
                PlayedRuntimeTicks: minutes(counts.playedMinutes),
                TotalRuntimeTicks: minutes(counts.totalMinutes),
            },
        })
    })
}

const titleBadge = (page: Page): Locator => page.locator('#popupFocusContainer .previewPopupTitle .previewGroupWatchedCount')
const groupBadge = (page: Page, name: string): Locator =>
    groupEntries(page).filter({ hasText: name }).locator('.previewGroupWatchedCount')
const groupIds = (page: Page): Locator => page.locator('#popupContentContainer [id^="group-"]')
const openGroupList = (page: Page): Promise<void> => page.locator('#previewPopup .previewPopupTitle h1').click()
/** The check icon. Below 100 % the icon is a ring without a path. */
const checkIcon = (badge: Locator): Locator => badge.locator('svg path')

async function seasonId(jf: Jellyfin, episodeId: string): Promise<string> {
    const { Items: [{ SeasonId }] } = await jf.api<{ Items: { SeasonId: string }[] }>('GET',
        `/Items?userId=${jf.provision.userId}&ids=${episodeId}&fields=SeasonId`)
    return SeasonId
}

async function openSeasonOne(page: Page, jf: Jellyfin): Promise<void> {
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
}

test('default HoursMinutes: played and total time of the season', async ({ page, jf }) => {
    await openSeasonOne(page, jf)
    await expect(titleCount(page)).toHaveText(/^\d+m \/ 9m$/)
})

test('Percentage: follows the playing position', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: Percentage, ShowWatchedCount: true })
    const playing = await jf.itemId(testShowEpisode(2, 3))
    await jf.setPlayed(playing, false)
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    await expect(titleCount(page)).toHaveText(/^\d+%$/)
    const before = parseInt(await titleCount(page).innerText())

    // 30 s of 6 minutes: 8.3 %.
    await jf.seek(page, 30)
    await expect.poll(async () => parseInt(await titleCount(page).innerText()) - before, { message: 'percent added' }).toBeGreaterThanOrEqual(8)
    expect(parseInt(await titleCount(page).innerText()) - before).toBeLessThanOrEqual(9)
})

const formats: [string, number, number, string][] = [
    ['HoursMinutes', HoursMinutes, 36 * 60 + 12, '1h 30m / 36h 12m'],
    ['AllUnits, days', AllUnits, 36 * 60, '1h 30m / 1d 12h'],
    ['AllUnits, months', AllUnits, 63 * 24 * 60, '1h 30m / 2mo 3d'],
    ['AllUnits, years', AllUnits, 425 * 24 * 60, '1h 30m / 1y 2mo'],
]
for (const [name, mode, totalMinutes, text] of formats) {
    test(`time format ${name} (mock): ${text}`, async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ WatchCountDisplayMode: mode, ShowWatchedCount: true })
        await mockWatchedCount(page, () => ({ played: 2, total: 9, playedMinutes: 90, totalMinutes }))
        await openSeasonOne(page, jf)
        await expect(titleCount(page)).toHaveText(text)
        await expect(checkIcon(titleBadge(page))).toHaveCount(0)
    })
}

// Mock: 2 of 9 played, 1h 30m of 36h.
const shown: Record<number, string> = { [Count]: '2/9 watched', [HoursMinutes]: '1h 30m / 36h', [AllUnits]: '1h 30m / 1d 12h', [Percentage]: '4%' }
const cycles: [string, number, number[]][] = [
    ['Count', Count, [Count, HoursMinutes, Percentage, Count]],
    ['HoursMinutes', HoursMinutes, [HoursMinutes, Percentage, Count, HoursMinutes]],
    ['AllUnits', AllUnits, [AllUnits, Percentage, Count, AllUnits]],
    ['Percentage', Percentage, [Percentage, Count, HoursMinutes, Percentage]],
]
for (const [name, mode, sequence] of cycles) {
    test(`click on the title count cycles count, time, percentage from ${name} (mock)`, async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ WatchCountDisplayMode: mode, ShowWatchedCount: true })
        await mockWatchedCount(page, () => ({ played: 2, total: 9, playedMinutes: 90, totalMinutes: 36 * 60 }))
        await openSeasonOne(page, jf)

        await expect(titleCount(page)).toHaveText(shown[sequence[0]])
        for (const next of sequence.slice(1)) {
            await titleBadge(page).click()
            await expect(titleCount(page)).toHaveText(shown[next])
        }
        // The click doesn't reach the title, which would open the group list.
        await expect(groupIds(page)).toHaveCount(0)
        await expect(listEntries(page).first()).toBeAttached()
    })
}

test('each count keeps its own mode, a click on a group count selects no group (mock)', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: HoursMinutes, ShowWatchedCount: true })
    await mockWatchedCount(page, () => ({ played: 2, total: 9, playedMinutes: 90, totalMinutes: 36 * 60 }))
    await openSeasonOne(page, jf)
    await titleBadge(page).click()
    await expect(titleCount(page)).toHaveText('4%')

    await openGroupList(page)
    await expect(groupIds(page)).toHaveCount(3)
    for (const name of ['Specials', 'Season 1', 'Season 2'])
        await expect(groupBadge(page, name).locator('.previewGroupWatchedCountText')).toHaveText('1h 30m / 36h')

    await groupBadge(page, 'Season 2').click()
    await expect(groupBadge(page, 'Season 2').locator('.previewGroupWatchedCountText')).toHaveText('4%')
    await expect(groupIds(page)).toHaveCount(3)
    for (const name of ['Specials', 'Season 1'])
        await expect(groupBadge(page, name).locator('.previewGroupWatchedCountText')).toHaveText('1h 30m / 36h')

    await groupEntries(page).filter({ hasText: 'Season 1' }).click()
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(titleCount(page)).toHaveText('4%')
})

test('100 % shows the check icon (mock)', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: Count, ShowWatchedCount: true })
    const seasonOne = await seasonId(jf, await jf.itemId(testShowEpisode(1, 4)))
    await mockWatchedCount(page, groupId => groupId === seasonOne
        ? { played: 9, total: 9, playedMinutes: 9, totalMinutes: 9 }
        : { played: 2, total: 6, playedMinutes: 2, totalMinutes: 6 })
    await openSeasonOne(page, jf)
    await expect(titleCount(page)).toHaveText('9/9 watched')
    await expect(checkIcon(titleBadge(page))).toHaveCount(1)

    await openGroupList(page)
    await expect(groupBadge(page, 'Season 2').locator('.previewGroupWatchedCountText')).toHaveText('2/6 watched')
    await expect(checkIcon(groupBadge(page, 'Season 1'))).toHaveCount(1)
    await expect(checkIcon(groupBadge(page, 'Season 2'))).toHaveCount(0)
})

test('ShowWatchedCount off: no count in title or group list, no WatchedCount request', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ShowWatchedCount: false })
    const requests: string[] = []
    page.on('request', request => {
        if (request.url().includes('/WatchedCount')) requests.push(request.url())
    })
    await openSeasonOne(page, jf)
    await expect(titleBadge(page)).toHaveCount(0)

    await openGroupList(page)
    await expect(groupIds(page)).toHaveCount(3)
    await expect(page.locator('#popupContentContainer .previewGroupWatchedCount')).toHaveCount(0)
    expect(requests).toEqual([])
})

test('played toggle: the group list count follows', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: Count, ShowWatchedCount: true })
    const playing = await jf.itemId(testShowEpisode(2, 1))
    const toggled = await jf.itemId(testShowEpisode(2, 2))
    await jf.setPlayed(toggled, false)
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    const before = await playedCount(titleCount(page), 6)

    await page.locator(`.previewItemEntry[data-id="${toggled}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(toggled)).Played, { message: 'played on the server' }).toBe(true)
    await expect(titleCount(page)).toHaveText(`${before + 1}/6 watched`)

    await openGroupList(page)
    await expect(groupBadge(page, 'Season 2').locator('.previewGroupWatchedCountText')).toHaveText(`${before + 1}/6 watched`)
})

test('Play Queue count includes additional parts', async ({ page, jf, pluginConfig, playQueue }) => {
    await playQueue.enable()
    await pluginConfig.set({ WatchCountDisplayMode: Count, ShowWatchedCount: true })
    const queue = await Promise.all([collectionMovie('A'), partMovie, collectionMovie('B')].map(p => jf.itemId(p)))
    await page.goto('/web/')
    await jf.play(page, queue)
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    await expect(listEntries(page)).toHaveCount(4)
    await expect(titleCount(page)).toHaveText(/^\d\/4 watched$/)
})
