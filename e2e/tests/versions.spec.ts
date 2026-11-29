import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin, ticksPerSecond, videoState } from '../lib/jellyfin'
import { collectionMovie, versionMovie } from '../lib/media'
import { description, letLateAnswerArrive, openPreview, playButton, popupTitle, progressBar, thumbnail, titleCount } from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

// A test that needs one version asks for it.
// The primary's media source id is its item id.

test('previewing another version: its runtime counts, playback stays', async ({ page, jf, server }, testInfo) => {
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await jf.seek(page, 30)
    await openPreview(page)

    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
    const switchButton = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`)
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
    const quickActions = [page.locator(`.previewItemEntry[data-id="${movie}"] .previewPlayStateButton`), page.locator(`.previewItemEntry[data-id="${movie}"] .previewFavoriteButton`)]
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

    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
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
    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
    await expect(select).toBeEnabled()
    await expect(select.locator('option')).toHaveText(['1080p', '4K'])
    const fourK = await select.locator('option', { hasText: '4K' }).getAttribute('value')
    await select.selectOption(fourK!)
    await page.screenshot({ path: testInfo.outputPath('version-4k.png') })

    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`).click()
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

    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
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
test('▶ on a collapsed entry resumes at the saved position, on the version that holds it', { tag: minimalView }, async ({ page, jf, server, playQueue }) => {
    await playQueue.enable()
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    const saved = server === '12' ? fourK : movie
    await jf.setPosition(saved, 40)

    await listAfterOtherMovies(page, jf, movie)
    await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`), 'versions not loaded yet').toBeDisabled()
    await playButton(page, movie).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(39)
    if (server === '12') expect((await jf.session(page)).PlayState?.MediaSourceId).toBe(fourK)
})

test('popup kept open (AutoClosePreview off): switch button on a non-playing entry starts the version, then is disabled', async ({ page, jf, pluginConfig, playQueue }) => {
    await playQueue.enable()
    await pluginConfig.set({ AutoClosePreview: false })
    const { movie, fourK } = await versionsWithoutProgress(page, jf)

    await listAfterOtherMovies(page, jf, movie)
    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewItemContainer`).click()
    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
    const switchButton = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`)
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
    await playQueue.enable()
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    const saved = server === '12' ? fourK : movie
    await jf.setPosition(saved, 40)

    await listAfterOtherMovies(page, jf, movie)
    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewItemContainer`).click()
    const select = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
    await expect(select).toBeEnabled()
    // Played and favorite act on the primary, disabled while another version shows on Jellyfin v12.
    await select.selectOption(movie)
    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewPlayStateButton`).click()
    await expect.poll(async () => (await jf.userData(movie)).Played, { message: 'played on the server' }).toBe(true)
    const serverSeconds = (await jf.userData(saved)).PlaybackPositionTicks / ticksPerSecond

    await select.selectOption(fourK)
    await page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
    expect(Math.abs((await videoState(page)).time - serverSeconds), `started at ${serverSeconds} s on the server`).toBeLessThan(10)
})

test('▶ on a collapsed entry without a saved position starts from the beginning', { tag: minimalView }, async ({ page, jf, server, playQueue }) => {
    await playQueue.enable()
    const { movie } = await versionsWithoutProgress(page, jf)

    await listAfterOtherMovies(page, jf, movie)
    await playButton(page, movie).click()

    await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
    expect((await videoState(page)).time).toBeLessThan(30)
    if (server === '12') expect((await jf.session(page)).PlayState?.MediaSourceId).toBe(movie)
})

test('ShowAlternateVersions off: no select, ▶ resumes the version that holds the position, the bar uses its runtime', { tag: minimalView }, async ({ page, jf, pluginConfig, server, playQueue }) => {
    await playQueue.enable()
    await pluginConfig.set({ ShowAlternateVersions: false })
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    const [saved, runtimeSeconds] = server === '12' ? [fourK, 90] : [movie, 60]
    await jf.setPosition(saved, 40)

    await listAfterOtherMovies(page, jf, movie)
    await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)).toHaveCount(0)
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

const versionSelect = (page: Page, movie: string): Locator => page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow select`)
const switchButton = (page: Page, movie: string): Locator => page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow .previewVersionPlayButton`)
const expand = (page: Page, itemId: string): Promise<void> => page.locator(`.previewItemEntry[data-id="${itemId}"] .previewItemContainer`).click()
const barWidth = async (page: Page, itemId: string): Promise<number> =>
    parseFloat((await progressBar(page, itemId).getAttribute('style'))!.match(/width:\s*([\d.]+)/)![1])

/** Whole minutes between now and the entry's "Ends at" time. */
const minutesUntilEnd = (page: Page, itemId: string): Promise<number> =>
    page.locator(`.endsAt[data-item-id="${itemId}"]`).evaluate(element => {
        const [, hours, minutes] = element.textContent!.match(/(\d\d):(\d\d)/)!
        const now = new Date()
        return (Number(hours) * 60 + Number(minutes) - now.getHours() * 60 - now.getMinutes() + 24 * 60) % (24 * 60)
    })

/** Changes fields of the 4K version in the Versions answer. */
async function patchFourK(page: Page, patch: (version: { Name: string, Item: Record<string, unknown> }) => object): Promise<void> {
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Items\/[^/]+\/Versions/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Versions = body.Versions.map((version: { Name: string, Item: Record<string, unknown> }) =>
            version.Name === '4K' ? { ...version, ...patch(version) } : version)
        await route.fulfill({ response, json: body })
    })
}

test.describe('non-playing entry with versions', () => {
    test.beforeEach(async ({ playQueue }) => {
        await playQueue.enable()
    })

    test('expanding the entry loads the versions, a click on the select keeps it open', { tag: minimalView }, async ({ page, jf }) => {
        const { movie } = await versionsWithoutProgress(page, jf)
        await listAfterOtherMovies(page, jf, movie)
        await expect(versionSelect(page, movie)).toBeDisabled()

        await expand(page, movie)
        await expect(versionSelect(page, movie)).toBeEnabled()
        await expect(versionSelect(page, movie).locator('option')).toHaveText(['1080p', '4K'])
        await versionSelect(page, movie).click()
        await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewListItemContent`)).toBeVisible()
    })

    test('switch button starts the selected version at its saved position', async ({ page, jf, server }) => {
        const { movie, fourK } = await versionsWithoutProgress(page, jf)
        // Jellyfin v12 saves progress on the version, 10.x on the primary.
        await jf.setPosition(server === '12' ? fourK : movie, 40)
        await listAfterOtherMovies(page, jf, movie)
        await expand(page, movie)
        await versionSelect(page, movie).selectOption(fourK)
        await switchButton(page, movie).click()

        await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
        await expect.poll(async () => (await videoState(page)).time, { message: 'resumed position' }).toBeGreaterThanOrEqual(39)
    })

    const starters: [string, (page: Page, movie: string) => Promise<void>][] = [
        ['▶', (page, movie) => playButton(page, movie).click()],
        ['the thumbnail overlay', async (page, movie) => {
            await page.locator(`.previewItemEntry[data-id="${movie}"] .previewCardOverlay`).hover()
            await page.locator(`.previewItemEntry[data-id="${movie}"] .previewStartButton`).click()
        }],
    ]
    for (const [name, start] of starters) {
        test(`selected version, then ${name}: starts that version`, { tag: name === '▶' ? minimalView : [] }, async ({ page, jf }) => {
            const { movie, fourK } = await versionsWithoutProgress(page, jf)
            await listAfterOtherMovies(page, jf, movie)
            await expand(page, movie)
            await versionSelect(page, movie).selectOption(fourK)
            await start(page, movie)

            await expect.poll(() => jf.nowPlaying(page), { message: 'started entry' }).toBe(movie)
            await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
        })
    }

    test('Normal view: versions load right away, the select works', async ({ page, jf }) => {
        const { movie, fourK } = await versionsWithoutProgress(page, jf)
        await listAfterOtherMovies(page, jf, movie)
        await expect(versionSelect(page, movie)).toBeEnabled()
        await versionSelect(page, movie).selectOption(fourK)
        await expect(switchButton(page, movie)).toBeEnabled()
        await switchButton(page, movie).click()
        await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
    })

    test('Jellyfin v12: a version shows its own saved bar', { tag: minimalView }, async ({ page, jf, server }) => {
        test.skip(server !== '12', 'Only Jellyfin v12 saves progress per version.')
        const { movie, fourK } = await versionsWithoutProgress(page, jf)
        // 45 s of the 90 s version. The server lists it first, as most recently played with a position.
        await jf.setPosition(fourK, 45)
        await listAfterOtherMovies(page, jf, movie)
        await expect(progressBar(page, movie)).toHaveCount(0)

        await expand(page, movie)
        await expect(versionSelect(page, movie)).toHaveValue(fourK)
        await expect(progressBar(page, movie)).toHaveAttribute('style', /width:\s*(49|50)[.%]/)
        await versionSelect(page, movie).selectOption(movie)
        await expect.poll(async () => await progressBar(page, movie).count() === 0 || await barWidth(page, movie) === 0,
            { message: 'no bar on the primary' }).toBe(true)
    })

    test('Jellyfin v12: played and favorite are disabled while another version shows', async ({ page, jf, server }) => {
        test.skip(server !== '12', 'Only Jellyfin v12 keeps user data per version.')
        const { movie, fourK } = await versionsWithoutProgress(page, jf)
        await listAfterOtherMovies(page, jf, movie)
        await expand(page, movie)
        const quickActions = [page.locator(`.previewItemEntry[data-id="${movie}"] .previewPlayStateButton`), page.locator(`.previewItemEntry[data-id="${movie}"] .previewFavoriteButton`)]

        await versionSelect(page, movie).selectOption(fourK)
        for (const button of quickActions) await expect(button).toBeDisabled()
        await versionSelect(page, movie).selectOption(movie)
        for (const button of quickActions) await expect(button).toBeEnabled()
    })
})

const switchCases: [string, boolean][] = [['reopen after a switch', true], ['popup kept open during a switch', false]]
for (const [name, autoClose] of switchCases) {
    test(`${name}: select on the playing version, switch button disabled, bar on the 90 s runtime`, async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ AutoClosePreview: autoClose })
        await page.goto('/web/')
        const movie = await jf.itemId(versionMovie)
        await jf.play(page, movie, { mediaSourceId: movie })
        await jf.seek(page, 30)
        await openPreview(page)
        const fourK = (await versionSelect(page, movie).locator('option', { hasText: '4K' }).getAttribute('value'))!
        await versionSelect(page, movie).selectOption(fourK)
        await switchButton(page, movie).click()
        await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
        await jf.command(page, 'Pause')
        await expect.poll(async () => (await videoState(page)).paused, { message: 'paused' }).toBe(true)

        if (autoClose) {
            await expect(page.locator('#previewPopup')).toHaveCount(0)
            await openPreview(page)
        }
        await expect(versionSelect(page, movie)).toHaveValue(fourK)
        await expect(switchButton(page, movie)).toBeDisabled()
        const expected = 100 * (await videoState(page)).time / 90
        await expect.poll(async () => Math.abs(await barWidth(page, movie) - expected), { message: 'bar on 90 s' }).toBeLessThan(3)
    })
}

// Jellyfin v12 saves the stop on 4K. Its message carries the primary with its own position, 0 here.
test('popup kept open, switch from 4K to the primary: the bar stays during the restart', async ({ page, jf, pluginConfig, serverConfig }) => {
    await pluginConfig.set({ AutoClosePreview: false })
    // Clips are shorter than the default. The stop would mark the movie played.
    await serverConfig.set({ MinResumeDurationSeconds: 0 })
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    await jf.play(page, movie, { mediaSourceId: fourK })
    await jf.seek(page, 30)
    await openPreview(page)
    await expect(versionSelect(page, movie)).toBeEnabled()
    await versionSelect(page, movie).selectOption(movie)
    await expect(progressBar(page, movie)).toBeAttached()

    await page.evaluate(itemId => {
        const state = window as unknown as { barGone: boolean }
        state.barGone = false
        new MutationObserver(() => {
            if (!document.querySelector(`.previewItemEntry[data-id="${itemId}"] .itemProgressBarForeground`)) state.barGone = true
        }).observe(document.getElementById('previewPopup')!, { subtree: true, childList: true })
    }, movie)
    await switchButton(page, movie).click()
    await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(movie)
    await expect.poll(async () => (await videoState(page)).time, { message: 'restarted' }).toBeGreaterThan(31)
    expect(await page.evaluate(() => (window as unknown as { barGone: boolean }).barGone), 'bar gone during the restart').toBe(false)

    // Jellyfin v12 lists a version with a saved position first. Later tests expect the primary first.
    await jf.command(page, 'Stop')
    await page.waitForURL(url => !url.href.includes('/video'))
    await jf.setPlayed(movie, false)
})

test('"Ends at" of a previewed version follows the playback rate', async ({ page, jf }) => {
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)
    const fourK = (await versionSelect(page, movie).locator('option', { hasText: '4K' }).getAttribute('value'))!
    await versionSelect(page, movie).selectOption(fourK)

    // 90 s at quarter speed: 6 minutes. The playing 60 s version would give 4.
    await page.evaluate(() => { document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')!.playbackRate = 0.25 })
    await expect.poll(() => minutesUntilEnd(page, movie), { message: 'quarter speed, 6 minutes left' }).toBeGreaterThanOrEqual(5)
})

test("previewed version's own title, description and image (mock)", async ({ page, jf }) => {
    await patchFourK(page, version => ({ Item: { ...version.Item, Name: 'Version Movie, 4K cut', Description: 'The 4K plot.', PrimaryImageTag: 'e2e4k' } }))
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)
    const title = page.locator(`.previewItemEntry[data-id="${movie}"] .previewItemTitle .actionSheetItemText`)
    const originalTitle = await title.innerText()
    const fourK = (await versionSelect(page, movie).locator('option', { hasText: '4K' }).getAttribute('value'))!

    await versionSelect(page, movie).selectOption(fourK)
    await expect(title).toHaveText('Version Movie, 4K cut')
    await expect(description(page, movie)).toHaveText('The 4K plot.')
    await expect(thumbnail(page, movie)).toHaveAttribute('style', new RegExp(`/Items/${fourK}/Images/Primary\\?tag=e2e4k`))

    await versionSelect(page, movie).selectOption(movie)
    await expect(title).toHaveText(originalTitle)
})

test("version without its own image keeps the item's image (mock)", async ({ page, jf }) => {
    await patchFourK(page, version => ({ Item: { ...version.Item, PrimaryImageTag: undefined } }))
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)
    const fourK = (await versionSelect(page, movie).locator('option', { hasText: '4K' }).getAttribute('value'))!
    await versionSelect(page, movie).selectOption(fourK)
    await expect(thumbnail(page, movie)).toHaveAttribute('style', new RegExp(`/Items/${movie}/Images/Primary`))
})

test('version without a name: listed as "Version <n>" (mock)', async ({ page, jf }) => {
    await patchFourK(page, () => ({ Name: '' }))
    await page.goto('/web/')
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)
    await expect(versionSelect(page, movie).locator('option')).toHaveText(['1080p', 'Version 2'])
})

test('item with a single source: no version select', async ({ page, jf }) => {
    await page.goto('/web/')
    const movie = await jf.itemId(collectionMovie('A'))
    await jf.play(page, movie)
    await openPreview(page)
    await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewListItemContent`)).toBeVisible()
    await expect(page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow`)).toHaveCount(0)
})

test('Jellyfin v12: crossing MaxResumePct on 4K counts once, the bar holds when the primary arrives at position 0', async ({ page, jf, server, pluginConfig }) => {
    test.skip(server !== '12', 'Only Jellyfin v12 sends the primary with position 0 (Video.PropagatePlayedState).')
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const { movie, fourK } = await versionsWithoutProgress(page, jf)
    await page.goto('/web/')
    await jf.play(page, movie, { mediaSourceId: fourK })
    await openPreview(page)
    await expect(titleCount(page)).toHaveText('0/1 watched')

    await jf.seek(page, 84)
    await expect(titleCount(page)).toHaveText('1/1 watched')
    // A pause sends a progress report with the position. The server marks all versions played, the primary arrives with position 0.
    await jf.command(page, 'Unpause')
    await jf.command(page, 'Pause')
    await expect.poll(async () => (await jf.userData(movie)).Played, { message: 'primary played on the server' }).toBe(true)
    await letLateAnswerArrive(page)
    await expect(titleCount(page)).toHaveText('1/1 watched')
    expect(await barWidth(page, movie)).toBeGreaterThan(90)
})
