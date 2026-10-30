import { type Page } from '@playwright/test'
import { videoState } from '../lib/jellyfin'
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
    test.fail(true, 'Known bug: onVideoTimeUpdate (InPlayerPreview.ts) calls updateItemProgressDom without checking ShowWatchProgress, '
        + 'so the first timeupdate after the popup opened adds the bar.')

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
