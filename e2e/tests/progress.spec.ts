import { type Page } from '@playwright/test'
import { type Jellyfin, ticksPerSecond, videoState } from '../lib/jellyfin'
import { flatShowEpisode, longShowEpisode } from '../lib/media'
import { openPreview, playButton, playedCount, progressBar, titleCount } from '../lib/player'
import { expect, test } from '../lib/test'

// A paused video still fires timeupdate on a seek, so seeks stand in for watching. All clips here are 60 s.

/** Whole minutes between now and the entry's "Ends at" time. */
const minutesUntilEnd = (page: Page, itemId: string): Promise<number> =>
    page.locator(`.endsAt[data-item-id="${itemId}"]`).evaluate(element => {
        const [, hours, minutes] = element.textContent!.match(/(\d\d):(\d\d)/)!
        const now = new Date()
        return (Number(hours) * 60 + Number(minutes) - now.getHours() * 60 - now.getMinutes() + 24 * 60) % (24 * 60)
    })

test('entry with a saved position: bar shows it, play button resumes there', async ({ page, jf }) => {
    const saved = await jf.itemId(longShowEpisode(5))
    await jf.setPosition(saved, 20)

    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(2)))
    await openPreview(page)
    await expect(progressBar(page, saved)).toHaveAttribute('style', /width:\s*33\./)

    await playButton(page, saved).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(saved)
    await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(19)
    expect((await videoState(page)).time).toBeLessThan(45)
})

test('playing entry: bar follows the position, counted as played from MaxResumePct on', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const playing = await jf.itemId(flatShowEpisode(2, 3))
    await jf.setPlayed(playing, false)

    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    const before = await playedCount(titleCount(page), 4)

    await jf.seek(page, 30)
    await expect(progressBar(page, playing)).toHaveAttribute('style', /width:\s*(49|50)\./)
    await expect(titleCount(page)).toHaveText(`${before}/4 watched`)

    // Server default: 90 %.
    await jf.seek(page, 57)
    await expect(progressBar(page, playing)).toHaveAttribute('style', /width:\s*9[45]\./)
    await expect(titleCount(page)).toHaveText(`${before + 1}/4 watched`)
})

test('"Ends at" follows the position and the playback rate', async ({ page, jf }) => {
    const playing = await jf.itemId(flatShowEpisode(2, 4))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    await expect.poll(() => minutesUntilEnd(page, playing), { message: 'normal speed, 1 minute left' }).toBeLessThanOrEqual(2)

    await page.evaluate(() => { document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')!.playbackRate = 0.25 })
    await expect.poll(() => minutesUntilEnd(page, playing), { message: 'quarter speed, 4 minutes left' }).toBeGreaterThanOrEqual(3)

    await jf.seek(page, 45)
    await expect.poll(() => minutesUntilEnd(page, playing), { message: 'quarter speed, 15 s of video left' }).toBeLessThanOrEqual(2)
})

test('ShowWatchProgress off: no bar, also not while playing', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ShowWatchProgress: false })
    const playing = await jf.itemId(flatShowEpisode(2, 1))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    await expect(progressBar(page, playing)).toHaveCount(0)

    await jf.seek(page, 30)
    // Negative check: the bar would come with the next timeupdate.
    await page.waitForTimeout(1000)
    await expect(progressBar(page, playing)).toHaveCount(0)
})

/** Started entry is playing at this time. An old video can't be meant: the session already reports the new item. */
async function expectStartedFromTheBeginning(page: Page, jf: Jellyfin, itemId: string): Promise<void> {
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(itemId)
    await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
    expect((await videoState(page)).time).toBeLessThan(15)
}

// The plugin stores currentTime * 10000000. About 1 in 9 video positions gives a fraction, and the server's route takes a whole number.
test('entry with a fractional position (mock): play button starts it', async ({ page, jf }) => {
    const entry = await jf.itemId(longShowEpisode(4))
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string, UserData: object }) => item.Id !== entry ? item : {
            ...item,
            UserData: { ...item.UserData, PlaybackPositionTicks: 200710000.00000003, PlayedPercentage: 33.45 },
        })
        await route.fulfill({ response, json: body })
    })

    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(3)))
    await openPreview(page)
    await playButton(page, entry).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(entry)
    await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(19)
})

test('played toggle on an entry with a saved position: bar goes, play button starts from the beginning', async ({ page, jf }) => {
    const saved = await jf.itemId(longShowEpisode(6))
    await jf.setPlayed(saved, false)
    await jf.setPosition(saved, 20)

    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(3)))
    await openPreview(page)
    await expect(progressBar(page, saved)).toHaveAttribute('style', /width:\s*33\./)

    await page.locator(`.previewItemEntry[data-id="${saved}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(saved)).Played, { message: 'played on the server' }).toBe(true)
    await expect(progressBar(page, saved)).toHaveCount(0)

    await playButton(page, saved).click()
    await expectStartedFromTheBeginning(page, jf, saved)
})

test('another client marks an entry played: bar goes', async ({ page, jf }) => {
    const saved = await jf.itemId(longShowEpisode(7))
    await jf.setPlayed(saved, false)
    await jf.setPosition(saved, 20)

    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(3)))
    await openPreview(page)
    await expect(progressBar(page, saved)).toHaveAttribute('style', /width:\s*33\./)

    await jf.setPlayed(saved, true)
    await expect(progressBar(page, saved)).toHaveCount(0)
})

test('another client saves a position: bar shows up', async ({ page, jf }) => {
    const entry = await jf.itemId(longShowEpisode(9))
    await jf.setPlayed(entry, false)

    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(3)))
    await openPreview(page)
    await expect(progressBar(page, entry)).toHaveCount(0)

    await jf.setPosition(entry, 20)
    await expect(progressBar(page, entry)).toHaveAttribute('style', /width:\s*33\./)
})

// Video element owns the position of the playing entry. The server sends 0 once it counts as played.
test('playing entry marked played, by another client and in the list: bar stays at the position', async ({ page, jf }) => {
    const playing = await jf.itemId(longShowEpisode(10))
    await jf.setPlayed(playing, false)

    await page.goto('/web/')
    await jf.play(page, playing)
    await jf.seek(page, 30)
    await openPreview(page)
    const atPosition = /width:\s*(49|50)\./
    await expect(progressBar(page, playing)).toHaveAttribute('style', atPosition)

    await jf.setPlayed(playing, true)
    await expect(page.locator(`.previewItemEntry[data-id="${playing}"] .previewPlayStateButton`)).toHaveAttribute('data-played', 'true')
    await expect(progressBar(page, playing)).toHaveAttribute('style', atPosition)

    await page.locator(`.previewItemEntry[data-id="${playing}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(playing)).Played, { message: 'unplayed on the server' }).toBe(false)
    await expect(progressBar(page, playing)).toHaveAttribute('style', atPosition)

    // Backdrop click closes the popup. The list comes back from what the plugin remembers.
    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await openPreview(page)
    await expect(progressBar(page, playing)).toHaveAttribute('style', atPosition)
})

test('popup kept open: play button on the entry played before resumes where it was', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ AutoClosePreview: false })
    // Clips are shorter than the default. A stop would mark the entry played and save no position.
    const serverConfig = await jf.api<Record<string, unknown>>('GET', '/System/Configuration')
    await jf.api('POST', '/System/Configuration', { ...serverConfig, MinResumeDurationSeconds: 0 })
    try {
        const first = await jf.itemId(longShowEpisode(11))
        const second = await jf.itemId(longShowEpisode(12))
        await jf.setPlayed(first, false)
        await jf.setPlayed(second, false)

        await page.goto('/web/')
        await jf.play(page, first)
        // Listed at the start. Moves on after that.
        await openPreview(page)
        await jf.seek(page, 30)

        await playButton(page, second).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'second entry' }).toBe(second)
        await expect(playButton(page, first)).toBeEnabled()

        await playButton(page, first).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'first entry again' }).toBe(first)
        await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(29)
        expect((await videoState(page)).time).toBeLessThan(45)
    } finally {
        await jf.api('POST', '/System/Configuration', serverConfig)
    }
})

test('past MaxResumePct, then next entry: previous entry has no bar, play button starts from the beginning', async ({ page, jf }) => {
    const first = await jf.itemId(longShowEpisode(13))
    await jf.setPlayed(first, false)
    await jf.setPlayed(await jf.itemId(longShowEpisode(14)), false)

    await page.goto('/web/')
    await jf.play(page, first)
    // jellyfin-web reports its last known position on stop. A seek while paused doesn't update that, so it plays for a moment.
    // Not playing alone: the stop right after the unpause can still carry the position before the seek.
    await jf.seek(page, 55)
    await jf.command(page, 'Unpause')
    await expect.poll(async () => (await videoState(page)).time, { message: 'plays past 56 s' }).toBeGreaterThan(56)
    await jf.next(page)
    await openPreview(page)

    await expect.poll(async () => (await jf.userData(first)).Played, { message: 'played on the server' }).toBe(true)
    await expect(progressBar(page, first)).toHaveCount(0)
    await playButton(page, first).click()
    await expectStartedFromTheBeginning(page, jf, first)
})

// Below MinResumePct (5 %, 3 s here) the server saves position 0 on stop. jellyfin-web reports the stop before it asks for the
// next entry (onPlaybackChanging). A slow next entry makes the stop message arrive while the previous entry still counts as playing.
test('below MinResumePct, then a slow next entry: previous entry has no bar', async ({ page, jf }) => {
    test.fail(true, 'Known bug: the stop message comes while the entry still counts as playing. The plugin keeps the live position for '
        + 'it, and only a finished entry gets its position cleared on leaving (finishedOnServerItemId).')
    const [first, second] = await Promise.all([longShowEpisode(18), longShowEpisode(19)].map(p => jf.itemId(p)))
    await jf.setPlayed(first, false)
    await jf.setPlayed(second, false)

    await page.goto('/web/')
    await jf.play(page, first)
    // play() pauses at 1 to 2 s. seek() waits only for a target more than 1 s away. The plugin stores a position once per
    // whole second, and the first one can come before it loaded the groups.
    await jf.seek(page, 0)
    await jf.seek(page, 2)
    await openPreview(page)
    await expect(progressBar(page, first), 'live bar before the next entry').toHaveCount(1)
    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await page.route(new RegExp(`/Items/${second}/PlaybackInfo`), async route => {
        await new Promise(resolve => setTimeout(resolve, 3000))
        await route.continue()
    })
    await jf.next(page)
    await openPreview(page)

    expect((await jf.userData(first)).PlaybackPositionTicks).toBe(0)
    await expect(progressBar(page, first)).toHaveCount(0)
})

test.describe('watched count before the popup was opened', () => {
    test.beforeEach(async ({ pluginConfig }) => {
        await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    })

    const longShowSize = 25

    /** Played count of the entry's season on the server. */
    async function serverPlayedCount(jf: Jellyfin, episode: string): Promise<number> {
        const { Items } = await jf.api<{ Items: { SeasonId: string }[] }>('GET', `/Items?userId=${jf.provision.userId}&ids=${episode}`)
        const { PlayedItemCount } = await jf.api<{ PlayedItemCount: number }>('GET', `/InPlayerPreview/Users/${jf.provision.userId}/Groups/${Items[0].SeasonId}/WatchedCount`)
        return PlayedItemCount
    }

    /** Waits until the plugin has what it loads ahead of the first popup. */
    async function playUntilLoaded(page: Page, jf: Jellyfin, itemId: string): Promise<void> {
        const items = page.waitForResponse(r => /\/Groups\/[^/]+\/Items/.test(r.url()))
        const count = page.waitForResponse(r => r.url().includes('/WatchedCount'), { timeout: 20_000 }).catch(() => undefined)
        await page.goto('/web/')
        await jf.play(page, itemId)
        await items
        await count
    }

    test('playing entry crosses MaxResumePct: count shows, with the entry', async ({ page, jf }) => {
        const playing = await jf.itemId(longShowEpisode(15))
        await jf.setPlayed(playing, false)
        const before = await serverPlayedCount(jf, playing)

        await playUntilLoaded(page, jf, playing)
        await jf.seek(page, 57)
        await openPreview(page)
        await expect(titleCount(page)).toHaveText(`${before + 1}/${longShowSize} watched`)
    })

    test('another client marks an entry played: count shows, with the entry', async ({ page, jf }) => {
        const playing = await jf.itemId(longShowEpisode(16))
        const other = await jf.itemId(longShowEpisode(17))
        await jf.setPlayed(playing, false)
        await jf.setPlayed(other, false)
        const before = await serverPlayedCount(jf, playing)

        await playUntilLoaded(page, jf, playing)
        await jf.setPlayed(other, true)
        // The message must arrive before the popup opens. Nothing to wait for on the page, the list isn't open.
        await page.waitForTimeout(1000)
        await openPreview(page)
        await expect(titleCount(page)).toHaveText(`${before + 1}/${longShowSize} watched`)
    })
})

test('MaxResumePct 50: the playing entry counts as played from 50 %', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const serverConfig = await jf.api<Record<string, unknown>>('GET', '/System/Configuration')
    // The frontend reads it once at startup.
    await jf.api('POST', '/System/Configuration', { ...serverConfig, MaxResumePct: 50 })
    try {
        const playing = await jf.itemId(longShowEpisode(8))
        await jf.setPlayed(playing, false)
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        const before = await playedCount(titleCount(page), 25)

        await jf.seek(page, 25)
        await expect(progressBar(page, playing)).toHaveAttribute('style', /width:\s*41\./)
        await expect(titleCount(page)).toHaveText(`${before}/25 watched`)

        await jf.seek(page, 35)
        await expect(titleCount(page)).toHaveText(`${before + 1}/25 watched`)
    } finally {
        await jf.api('POST', '/System/Configuration', serverConfig)
    }
})

// 10.x marks a played item unplayed when its playback starts (SessionManager.OnPlaybackStart), Jellyfin v12 keeps it played.
// The plugin follows the server: on 10.x the entry counts again past MaxResumePct.
test('rewatching a played entry: counted once, also past MaxResumePct', async ({ page, jf, pluginConfig, server }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const playing = await jf.itemId(flatShowEpisode(2, 4))
    await jf.setPlayed(playing, true)
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)
    const playedButton = expect(page.locator(`.previewItemEntry[data-id="${playing}"] .previewPlayStateButton`))
    if (server === '12') await playedButton.toHaveAttribute('data-played', 'true')
    else await playedButton.not.toHaveAttribute('data-played', 'true')
    const before = await playedCount(titleCount(page), 4)

    await jf.seek(page, 30)
    await expect(progressBar(page, playing)).toHaveAttribute('style', /width:\s*(49|50)\./)
    await expect(titleCount(page)).toHaveText(`${before}/4 watched`)

    await jf.seek(page, 57)
    await expect(progressBar(page, playing)).toHaveAttribute('style', /width:\s*9[45]\./)
    await expect(titleCount(page)).toHaveText(`${server === '12' ? before : before + 1}/4 watched`)
})

test('quarter speed: "Ends at" of the other entries follows too', async ({ page, jf }) => {
    const other = await jf.itemId(longShowEpisode(22))
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(21)))
    await openPreview(page)
    await expect.poll(() => minutesUntilEnd(page, other), { message: 'normal speed, 1 minute left' }).toBeLessThanOrEqual(2)

    await page.evaluate(() => { document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')!.playbackRate = 0.25 })
    await expect.poll(() => minutesUntilEnd(page, other), { message: 'quarter speed, 4 minutes left' }).toBeGreaterThanOrEqual(3)
})

// The clips are 60 s, too short to tell a saved position apart in whole minutes.
test('"Ends at" of an entry with a saved position counts from there (mock)', async ({ page, jf }) => {
    const entry = await jf.itemId(longShowEpisode(22))
    const minute = 60 * ticksPerSecond
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string, UserData: object }) => item.Id !== entry ? item : {
            ...item,
            RunTimeTicks: 60 * minute,
            UserData: { ...item.UserData, PlaybackPositionTicks: 50 * minute, PlayedPercentage: 83.3 },
        })
        await route.fulfill({ response, json: body })
    })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(21)))
    await openPreview(page)

    const left = await minutesUntilEnd(page, entry)
    expect(left).toBeGreaterThanOrEqual(9)
    expect(left).toBeLessThanOrEqual(11)
})
