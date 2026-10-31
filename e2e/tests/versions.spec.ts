import { videoState } from '../lib/jellyfin'
import { versionMovie } from '../lib/media'
import { openPreview, progressBar } from '../lib/player'
import { expect, test } from '../lib/test'

// 12 plays the most recently played version by default. So a test that needs one version asks for it.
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

    // Played state is per version on 12. These buttons act on the listed version.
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
