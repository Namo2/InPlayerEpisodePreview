import { type Page } from '@playwright/test'
import { test } from '../lib/test'

// The page fixture's check on errors in the browser. A check that can't fail proves nothing.

const logPluginError = (page: Page): Promise<void> =>
    page.evaluate(() => console.error('[InPlayerEpisodePreview] test error', []))

const throwFromPage = (page: Page): Promise<unknown> => Promise.all([
    page.waitForEvent('pageerror', error => error.message === 'test error'),
    page.evaluate(() => { setTimeout(() => { throw new Error('test error') }) }),
])

test('plugin logs an error: test fails', async ({ page }) => {
    test.fail()
    await logPluginError(page)
})

test('plugin script throws an error: test fails', async ({ page }) => {
    test.fail()
    await page.route(/\/InPlayerPreview\/ClientScript/, route => route.fulfill({
        contentType: 'application/javascript',
        body: "setTimeout(() => { throw new Error('test error') })",
    }))
    await Promise.all([
        page.waitForEvent('pageerror', error => error.message === 'test error'),
        page.goto('/web/'),
    ])
})

test('page error from another script: test passes', async ({ page }) => {
    await throwFromPage(page)
})

test.describe('with an allowed error', () => {
    test.use({ allowedPluginErrors: [/test error/] })

    test('plugin logs that error: test passes', async ({ page }) => {
        await logPluginError(page)
    })
})

test.describe('with a failed request', () => {
    test.use({ allowedPluginErrors: [/Couldn't look up the item of a details page/] })

    // ApiClient rejects with a Response. Without the plugin's own catch, that's a page error without a stack: this check can't see it.
    test('item lookup on a details page: the plugin logs it', async ({ page, jf }) => {
        await page.route(new RegExp(`/Items/${jf.provision.playlistId}`), route => route.fulfill({ status: 500, body: 'forced' }))
        await Promise.all([
            page.waitForEvent('console', message => message.text().startsWith("[InPlayerEpisodePreview] Couldn't look up the item of a details page")),
            page.goto(`/web/#/details?id=${jf.provision.playlistId}`),
        ])
    })
})
