import { type Locator } from '@playwright/test'
import { flatShowEpisode } from '../lib/media'
import { description, openPreview, thumbnail } from '../lib/player'
import { expect, test } from '../lib/test'

// Styles.css: 6 px on descriptions, 32 px on thumbnails. Hovering reveals them.
const blurredDescription = 'blur(6px)'
const blurredThumbnail = 'blur(32px)'
const revealed = 'blur(0px)'

const expectBlurClass = async (locator: Locator, blurred: boolean): Promise<void> => {
    if (blurred) await expect(locator).toHaveClass(/\bblur\b/)
    else await expect(locator).not.toHaveClass(/\bblur\b/)
}

test.describe('blur settings', () => {
    test('off by default: nothing blurred', async ({ page, jf }) => {
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)

        await expect(description(page, playing)).toHaveCSS('filter', 'none')
        await expect(thumbnail(page, playing)).toHaveCSS('filter', 'none')
    })

    test('BlurDescription alone leaves the thumbnail', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ BlurDescription: true })
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await page.mouse.move(0, 0)

        await expect(description(page, playing)).toHaveCSS('filter', blurredDescription)
        await expect(thumbnail(page, playing)).toHaveCSS('filter', 'none')
    })

    test('BlurThumbnail alone leaves the description', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ BlurThumbnail: true })
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await page.mouse.move(0, 0)

        await expect(description(page, playing)).toHaveCSS('filter', 'none')
        await expect(thumbnail(page, playing)).toHaveCSS('filter', blurredThumbnail)
    })

    test('both on: played and unplayed entries blurred, hover reveals', async ({ page, jf, pluginConfig }, testInfo) => {
        await pluginConfig.set({ BlurDescription: true, BlurThumbnail: true })
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        const played = await jf.itemId(flatShowEpisode(1, 2))
        await jf.setPlayed(played, true)

        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await page.mouse.move(0, 0)

        await expect(description(page, playing)).toHaveCSS('filter', blurredDescription)
        await expect(thumbnail(page, playing)).toHaveCSS('filter', blurredThumbnail)
        await expectBlurClass(description(page, played), true)
        await expectBlurClass(thumbnail(page, played), true)
        await page.screenshot({ path: testInfo.outputPath('blurred.png') })

        await description(page, playing).hover()
        await expect(description(page, playing)).toHaveCSS('filter', revealed)
        await thumbnail(page, playing).hover()
        await expect(thumbnail(page, playing)).toHaveCSS('filter', revealed)
    })

    test('OnlyBlurUnwatched alone, blur settings off: nothing blurred', async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ OnlyBlurUnwatched: true })
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        const unplayed = await jf.itemId(flatShowEpisode(1, 3))
        await jf.setPlayed(unplayed, false)
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)

        for (const id of [playing, unplayed]) {
            await expectBlurClass(description(page, id), false)
            await expectBlurClass(thumbnail(page, id), false)
        }
    })
})

test.describe('OnlyBlurUnwatched', () => {
    test.beforeEach(async ({ pluginConfig }) => {
        await pluginConfig.set({ BlurDescription: true, BlurThumbnail: true, OnlyBlurUnwatched: true })
    })

    test('played entry stays clear, played toggle lifts and restores the blur', async ({ page, jf }) => {
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        const played = await jf.itemId(flatShowEpisode(1, 2))
        const unplayed = await jf.itemId(flatShowEpisode(1, 3))
        await jf.setPlayed(played, true)
        await jf.setPlayed(unplayed, false)

        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)

        await expectBlurClass(description(page, played), false)
        await expectBlurClass(thumbnail(page, played), false)
        await expectBlurClass(description(page, unplayed), true)
        await expectBlurClass(thumbnail(page, unplayed), true)

        const toggle = page.locator(`.previewItemEntry[data-id="${unplayed}"] .previewPlayStateButton`)
        await toggle.click()
        await expect.poll(async () => (await jf.userData(unplayed)).Played, { message: 'played on the server' }).toBe(true)
        await expectBlurClass(description(page, unplayed), false)
        await expectBlurClass(thumbnail(page, unplayed), false)

        await toggle.click()
        await expect.poll(async () => (await jf.userData(unplayed)).Played, { message: 'unplayed on the server' }).toBe(false)
        await expectBlurClass(description(page, unplayed), true)
        await expectBlurClass(thumbnail(page, unplayed), true)
    })

    test('another client marks an entry played: the blur lifts, and returns when unmarked', async ({ page, jf }) => {
        const playing = await jf.itemId(flatShowEpisode(1, 1))
        const other = await jf.itemId(flatShowEpisode(1, 3))
        await jf.setPlayed(other, false)

        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await expectBlurClass(description(page, other), true)
        await expectBlurClass(thumbnail(page, other), true)

        await jf.setPlayed(other, true)
        await expectBlurClass(description(page, other), false)
        await expectBlurClass(thumbnail(page, other), false)

        await jf.setPlayed(other, false)
        await expectBlurClass(description(page, other), true)
        await expectBlurClass(thumbnail(page, other), true)
    })

    test('playing entry clears once it counts as played (MaxResumePct)', async ({ page, jf }) => {
        const playing = await jf.itemId(flatShowEpisode(1, 4))
        await jf.setPlayed(playing, false)

        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        await expectBlurClass(description(page, playing), true)
        await expectBlurClass(thumbnail(page, playing), true)

        await jf.seek(page, 30)
        await expectBlurClass(description(page, playing), true)

        // Server default: 90 %.
        await jf.seek(page, 57)
        await expectBlurClass(description(page, playing), false)
        await expectBlurClass(thumbnail(page, playing), false)
    })
})
