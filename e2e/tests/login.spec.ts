import { type Page } from '@playwright/test'
import { flatShowEpisode, testShowEpisode } from '../lib/media'
import { logInThroughUi, openPreview, playedCount, thumbnail, titleCount } from '../lib/player'
import { requestsAnswered } from '../lib/requests'
import { expect, test } from '../lib/test'

// Own login. Logging out revokes the token, and the other tests share dev's saved one.
test.use({ storageState: { cookies: [], origins: [] } })

/** A person logs out from the home page once it has loaded. The plugin's requests for this route could race the logout otherwise. */
async function logOut(page: Page): Promise<void> {
    // Not networkidle: the page reached it at its first load, the wait returns at once.
    await expect(page.locator('.homePage:visible')).toBeVisible()
    await requestsAnswered(page)
    await page.evaluate(() => (window as any).Dashboard.logout())
}

test('logged out at the start, login through the UI: the button works, settings apply', async ({ page, jf, pluginConfig }) => {
    // Not the default. The frontend loads the settings once the user is logged in.
    await pluginConfig.set({ BlurThumbnail: true })
    const playing = await jf.itemId(flatShowEpisode(1, 1))
    await page.goto('/web/')
    await logInThroughUi(page, 'dev', 'dev')
    try {
        await jf.play(page, playing)
        await openPreview(page)
        await expect(thumbnail(page, playing)).toHaveClass(/\bblur\b/)
    } finally {
        await jf.command(page, 'Stop')
        await page.waitForURL(url => !url.href.includes('/video'))
        await logOut(page)
    }
})

test('logout and login in the same tab: button and popup work, UserDataChanged still arrives', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ WatchCountDisplayMode: 0, ShowWatchedCount: true })
    const playing = await jf.itemId(testShowEpisode(2, 1))
    const other = await jf.itemId(testShowEpisode(2, 4))
    await jf.setPlayed(other, false)

    await page.goto('/web/')
    await logInThroughUi(page, 'dev', 'dev')
    await jf.play(page, playing)
    await openPreview(page)
    await jf.command(page, 'Stop')
    await page.waitForURL(url => !url.href.includes('/video'))
    // A reload would start the plugin anew, and this test would prove nothing.
    await page.evaluate(() => { (window as any).__sameTab = true })
    await logOut(page)
    await logInThroughUi(page, 'dev', 'dev')

    try {
        await jf.play(page, playing)
        await openPreview(page)
        const before = await playedCount(titleCount(page), 6)
        await jf.setPlayed(other, true)
        await expect(titleCount(page)).toHaveText(`${before + 1}/6 watched`)
        expect(await page.evaluate(() => (window as any).__sameTab), 'page got reloaded').toBe(true)
    } finally {
        await jf.command(page, 'Stop')
        await page.waitForURL(url => !url.href.includes('/video'))
        await logOut(page)
    }
})
