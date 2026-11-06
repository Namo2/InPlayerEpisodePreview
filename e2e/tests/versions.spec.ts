import { type Page } from '@playwright/test'
import { type Jellyfin, ticksPerSecond, videoState } from '../lib/jellyfin'
import { collectionMovie, versionMovie } from '../lib/media'
import { openPreview, playButton, popupTitle, progressBar } from '../lib/player'
import { expect, test } from '../lib/test'

// A test that needs one version asks for it.
// The primary's media source id is its item id.

test('previewing another version: its runtime counts, playback stays', async ({ page, jf, server }, testInfo) => {
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await jf.seek(page, 30)
    await openPreview(page)

    const select = page.locator(`#versionRow-${movie} select`)
    const switchButton = page.locator(`#versionRow-${movie} .previewVersionPlayButton`)
    await expect(select).toBeEnabled()
    await expect(select).toHaveValue(movie)
    await expect(progressBar(page, movie)).toHaveAttribute('style', /width:\s*(49|50)\./)
    await expect(switchButton).toBeDisabled()

    const fourK = (await select.locator('option', { hasText: '4K' }).getAttribute('value'))!
    await select.selectOption(fourK)
    // Same position in a 90 s version.
    await expect(progressBar(page, movie)).toHaveAttribute('style', /width:\s*33\./)
    await expect(switchButton).toBeEnabled()
    await page.screenshot({ path: testInfo.outputPath('version-preview.png') })

    // HasUserDataPerVersion is true on Jellyfin v12. These buttons act on the listed version.
    const quickActions = [page.locator(`#playStateButton-${movie}`), page.locator(`#favoriteButton-${movie}`)]
    for (const button of quickActions) {
        if (server === '12') await expect(button).toBeDisabled()
        else await expect(button).toBeEnabled()
    }

    expect((await jf.session(page)).PlayState?.MediaSourceId).toBe(movie)
    expect((await videoState(page)).time).toBeGreaterThanOrEqual(29)

    await select.selectOption(movie)
    await expect(progressBar(page, movie)).toHaveAttribute('style', /width:\s*(49|50)\./)
    await expect(switchButton).toBeDisabled()
    for (const button of quickActions) await expect(button).toBeEnabled()
})

test('ShowWatchProgress off: no bar while previewing another version', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ShowWatchProgress: false })
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)

    const select = page.locator(`#versionRow-${movie} select`)
    await expect(select).toBeEnabled()
    const fourK = (await select.locator('option', { hasText: '4K' }).getAttribute('value'))!
    await select.selectOption(fourK)

    await jf.seek(page, 30)
    // Negative check: the bar would come with the next timeupdate.
    await page.waitForTimeout(1000)
    await expect(progressBar(page, movie)).toHaveCount(0)
})

test('version switch on the playing item keeps the position', async ({ page, jf }, testInfo) => {
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await jf.seek(page, 20)

    await openPreview(page)
    // Versions load when the entry expands. The playing entry is expanded from the start.
    const select = page.locator(`#versionRow-${movie} select`)
    await expect(select).toBeEnabled()
    await expect(select.locator('option')).toHaveText(['1080p', '4K'])
    const fourK = await select.locator('option', { hasText: '4K' }).getAttribute('value')
    await select.selectOption(fourK!)
    await page.screenshot({ path: testInfo.outputPath('version-4k.png') })

    await page.locator(`#versionRow-${movie} .previewVersionPlayButton`).click()
    await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
    // Resumes where the 1080p version was, not at 0.
    await expect.poll(async () => (await videoState(page)).time, { message: 'position after switch' }).toBeGreaterThanOrEqual(19)
    expect((await videoState(page)).time).toBeLessThan(45)
})

test('previewing a shorter version than the playing one: position clamps to its end', async ({ page, jf }) => {
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    const { Versions } = await jf.api<{ Versions: { Id: string, Name: string }[] }>('GET', `/InPlayerPreview/Users/${jf.provision.userId}/Items/${movie}/Versions`)
    const fourK = Versions.find(v => v.Name === '4K')!.Id

    await jf.play(page, movie, { mediaSourceId: fourK })
    // 80 s of the 90 s version: past the end of the 60 s one, but not yet played (MaxResumePct 90).
    await jf.seek(page, 80)
    await openPreview(page)

    const select = page.locator(`#versionRow-${movie} select`)
    await expect(select).toBeEnabled()
    await expect(select).toHaveValue(fourK)
    await expect(progressBar(page, movie)).toHaveAttribute('style', /width:\s*88\./)

    await select.selectOption(movie)
    await expect(progressBar(page, movie)).toHaveAttribute('style', /width:\s*100%/)
})

/** Ids of the movie and its 4K version. Unplaying the movie clears the progress of all versions. */
async function versionsWithoutProgress(page: Page, jf: Jellyfin): Promise<{ movie: string, fourK: string }> {
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    const { Versions } = await jf.api<{ Versions: { Id: string, Name: string }[] }>('GET', `/InPlayerPreview/Users/${jf.provision.userId}/Items/${movie}/Versions`)
    await jf.setPlayed(movie, false)
    return { movie, fourK: Versions.find(v => v.Name === '4K')!.Id }
}

/** Later queue entry: the movie is listed collapsed. */
async function listAfterOtherMovies(page: Page, jf: Jellyfin, movie: string): Promise<void> {
    const others = await Promise.all([collectionMovie('A'), collectionMovie('B')].map(p => jf.itemId(p)))
    await jf.play(page, [...others, movie])
    await jf.next(page)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
}

// Jellyfin v12 saves progress on the played version, 10.x on the primary.
test('▶ on a collapsed entry resumes at the saved position, on the version that holds it', async ({ page, jf, server, playQueue }) => {
    await playQueue.enable()
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    const saved = server === '12' ? fourK : movie
    await jf.setPosition(saved, 40)

    await listAfterOtherMovies(page, jf, movie)
    await expect(page.locator(`#versionRow-${movie} select`), 'versions not loaded yet').toBeDisabled()
    await playButton(page, movie).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(39)
    if (server === '12') expect((await jf.session(page)).PlayState?.MediaSourceId).toBe(fourK)
})

test('popup kept open (AutoClosePreview off): switch button on a non-playing entry starts the version, then is disabled', async ({ page, jf, pluginConfig, playQueue }) => {
    test.fail(true, 'Known bug: startVersion sets the button state before the entry is the playing one. Nothing updates it after.')
    await playQueue.enable()
    await pluginConfig.set({ AutoClosePreview: false })
    const { movie, fourK } = await versionsWithoutProgress(page, jf)

    await listAfterOtherMovies(page, jf, movie)
    await page.locator(`#item-${movie} .previewItemContainer`).click()
    const select = page.locator(`#versionRow-${movie} select`)
    const switchButton = page.locator(`#versionRow-${movie} .previewVersionPlayButton`)
    await expect(select).toBeEnabled()
    await select.selectOption(fourK)
    await expect(switchButton).toBeEnabled()

    await switchButton.click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
    await expect(page.locator('#popupFocusContainer')).toBeVisible()
    await expect(select).toHaveValue(fourK)
    await expect(switchButton).toBeDisabled()
})

// Marking played clears the saved position. Jellyfin v12 propagates played to all versions.
test('played toggle after the versions loaded, then switch button: starts at the position the server has now', async ({ page, jf, server, playQueue }) => {
    test.fail(true, 'Known bug: startVersion takes the position from the versions as loaded, before the played toggle cleared it.')
    await playQueue.enable()
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    const saved = server === '12' ? fourK : movie
    await jf.setPosition(saved, 40)

    await listAfterOtherMovies(page, jf, movie)
    await page.locator(`#item-${movie} .previewItemContainer`).click()
    const select = page.locator(`#versionRow-${movie} select`)
    await expect(select).toBeEnabled()
    // Played and favorite act on the primary, disabled while another version shows on Jellyfin v12.
    await select.selectOption(movie)
    await page.locator(`#playStateButton-${movie}`).click()
    await expect.poll(async () => (await jf.userData(movie)).Played, { message: 'played on the server' }).toBe(true)
    const serverSeconds = (await jf.userData(saved)).PlaybackPositionTicks / ticksPerSecond

    await select.selectOption(fourK)
    await page.locator(`#versionRow-${movie} .previewVersionPlayButton`).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
    expect(Math.abs((await videoState(page)).time - serverSeconds), `started at ${serverSeconds} s on the server`).toBeLessThan(10)
})

test('▶ on a collapsed entry without a saved position starts from the beginning', async ({ page, jf, server, playQueue }) => {
    await playQueue.enable()
    const { movie } = await versionsWithoutProgress(page, jf)

    await listAfterOtherMovies(page, jf, movie)
    await playButton(page, movie).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
    expect((await videoState(page)).time).toBeLessThan(30)
    if (server === '12') expect((await jf.session(page)).PlayState?.MediaSourceId).toBe(movie)
})

test('ShowAlternateVersions off: no select, ▶ resumes the version that holds the position, the bar uses its runtime', async ({ page, jf, pluginConfig, server, playQueue }) => {
    await playQueue.enable()
    await pluginConfig.set({ ShowAlternateVersions: false })
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    const [saved, runtimeSeconds] = server === '12' ? [fourK, 90] : [movie, 60]
    await jf.setPosition(saved, 40)

    await listAfterOtherMovies(page, jf, movie)
    await expect(page.locator(`#versionRow-${movie} select`)).toHaveCount(0)
    await playButton(page, movie).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(39)
    expect((await jf.session(page)).PlayState?.MediaSourceId).toBe(saved)

    await jf.command(page, 'Pause')
    await expect.poll(async () => (await videoState(page)).paused, { message: 'video paused' }).toBe(true)
    await openPreview(page)
    // Jellyfin v12 plays the 90 s version there. The 60 s runtime of the primary would give at least 65 %.
    const percent = 100 * (await videoState(page)).time / runtimeSeconds
    const style = await progressBar(page, movie).getAttribute('style')
    const width = parseFloat(style!.match(/width:\s*([\d.]+)/)![1])
    expect(Math.abs(width - percent)).toBeLessThan(3)
})
