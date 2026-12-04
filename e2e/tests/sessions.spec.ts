import { type Browser, type Page } from '@playwright/test'
import { collectionMovie, longShowEpisode, testShowEpisode } from '../lib/media'
import { logInThroughUi, openDetails, openPreview, playButton, popupTitle } from '../lib/player'
import { expect, minimalView, test } from '../lib/test'

// dev on two devices at once. The second device logs in on its own: a fresh browser context gets its own device id.

const pluginLogPrefix = '[InPlayerEpisodePreview]'

interface SecondDevice {
    page: Page
    /** Logs out, closes the context, and fails on plugin errors in its browser. */
    close: () => Promise<void>
}

async function secondDevice(browser: Browser, baseURL: string, userId: string, { playQueue = false } = {}): Promise<SecondDevice> {
    // browser.newContext() takes the project's options, dev's saved login too. That would be the same device.
    const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('console', message => {
        if (message.type() === 'error' && message.text().startsWith(pluginLogPrefix)) errors.push(message.text())
    })
    // Same as the page fixture: no pre-roll intro.
    await page.addInitScript(id => localStorage.setItem(`${id}-enableCinemaMode`, 'false'), userId)
    if (playQueue) {
        await page.route(/\/InPlayerPreview\/PluginSettings/, async route => {
            const response = await route.fetch()
            await route.fulfill({ response, json: { ...await response.json(), DisablePlayQueue: false } })
        })
    }
    await page.goto('/web/')
    await logInThroughUi(page, 'dev', 'dev')
    return {
        page,
        close: async () => {
            await page.evaluate(() => (window as any).Dashboard.logout()).catch(() => undefined)
            await context.close()
            expect(errors, 'plugin errors in the second browser').toEqual([])
        },
    }
}

test('▶ on one device switches only that device', { tag: minimalView }, async ({ page, browser, baseURL, jf }) => {
    const other = await secondDevice(browser, baseURL!, jf.provision.userId)
    try {
        const [first, next, elsewhere] = await Promise.all([testShowEpisode(1, 2), testShowEpisode(1, 3), longShowEpisode(3)].map(p => jf.itemId(p)))
        await page.goto('/web/')
        await jf.play(page, first)
        await jf.play(other.page, elsewhere)

        await openPreview(page)
        await playButton(page, next).click()
        await expect.poll(() => jf.nowPlaying(page), { message: 'first device' }).toBe(next)
        expect(await jf.nowPlaying(other.page)).toBe(elsewhere)
    } finally {
        await other.close()
    }
})

test('source playlist on one device: the other device keeps its own groups', async ({ page, browser, baseURL, jf }) => {
    const other = await secondDevice(browser, baseURL!, jf.provision.userId)
    try {
        const member = await jf.itemId(collectionMovie('C'))
        await openDetails(page, jf.provision.playlistId)
        await jf.play(page, member)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')

        await jf.play(other.page, member)
        await openPreview(other.page)
        await expect(popupTitle(other.page)).toHaveText('Search Collections/Playlists')
    } finally {
        await other.close()
    }
})

test("one device's Play Queue is not the other's", async ({ page, browser, baseURL, jf, playQueue }) => {
    await playQueue.enable()
    const other = await secondDevice(browser, baseURL!, jf.provision.userId, { playQueue: true })
    try {
        const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
        await page.goto('/web/')
        await jf.play(page, queue)
        await jf.next(page)
        await openPreview(page)
        await expect(popupTitle(page)).toHaveText('Play Queue')

        // A single episode id plays the rest of its series, in order: no queue group.
        await jf.play(other.page, queue[1])
        await openPreview(other.page)
        await expect(popupTitle(other.page)).toHaveText('Season 2')
    } finally {
        await other.close()
    }
})
