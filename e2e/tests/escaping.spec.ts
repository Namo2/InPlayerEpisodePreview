import { type Locator, type Page } from '@playwright/test'
import { flatShowEpisode, sharedMovie, versionMovie } from '../lib/media'
import { description, expectPlaying, groupEntries, openDetails, openPreview, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

// Any user who can name a playlist or edit metadata sets these texts. Other users' browsers show them.

// Runs if parsed as HTML: src=x fails to load, so onerror fires.
const scriptName = '<img src=x onerror=window.__xss=1> Name'
const scriptDescription = 'Plot with <i>markup</i> <img src=x onerror=window.__xss=2>'
const plainName = 'A<B & C &amp; D'

/** Negative check: the broken image's error event needs a moment. */
async function expectNoScriptRan(page: Page, where: string): Promise<void> {
    await page.waitForTimeout(1000)
    expect(await page.evaluate(() => (window as any).__xss), `script ran: ${where}`).toBeUndefined()
}

const entryName = (page: Page, itemId: string): Locator => page.locator(`#item-${itemId} .previewItemTitle .actionSheetItemText`)

test('playlist name with HTML: shows as text in title and group list, runs nothing', async ({ page, jf }, testInfo) => {
    const member = await jf.itemId(sharedMovie('One'))
    const { Id: playlistId } = await jf.api<{ Id: string }>('POST', '/Playlists', {
        Name: scriptName, Ids: [member], UserId: jf.provision.userId, MediaType: 'Video',
    })
    try {
        await openDetails(page, playlistId)
        await expectNoScriptRan(page, 'jellyfin-web details page')
        await page.locator('.btnPlay:visible').click()
        await expectPlaying(page)

        await openPreview(page)
        await expect(popupTitle(page)).toHaveText(scriptName)

        await page.locator('#previewPopup .previewPopupTitle').click()
        await expect(groupEntries(page)).toHaveCount(1)
        await page.screenshot({ path: testInfo.outputPath('group-list.png') })
        await expectNoScriptRan(page, 'group list')
        await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(scriptName)
    } finally {
        await jf.api('DELETE', `/Items/${playlistId}`)
    }
})

test('entry name and description with HTML (mock): name as text, description keeps markup, runs nothing', async ({ page, jf }, testInfo) => {
    const playing = await jf.itemId(flatShowEpisode(1, 1))
    const other = await jf.itemId(flatShowEpisode(1, 2))
    const patches: Record<string, object> = {
        [playing]: { Name: scriptName, Description: scriptDescription },
        [other]: { Name: plainName },
    }
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string }) => ({ ...item, ...patches[item.Id] }))
        await route.fulfill({ response, json: body })
    })

    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(description(page, playing).locator('i')).toHaveText('markup')
    await page.screenshot({ path: testInfo.outputPath('entries.png') })
    await expectNoScriptRan(page, 'entry list')
    await expect(entryName(page, playing)).toHaveText(scriptName)
    await expect(entryName(page, other)).toHaveText(plainName)
})

test('version name and description with HTML (mock): name as text, description keeps markup, runs nothing', async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Items\/[^/]+\/Versions/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Versions = body.Versions.map((version: { Item: object }) => ({
            ...version,
            Name: scriptName,
            Item: { ...version.Item, Name: scriptName, Description: scriptDescription },
        }))
        await route.fulfill({ response, json: body })
    })

    await page.goto('/web/')
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreview(page)

    // Versions load when the entry expands, then the entry shows the selected version's data.
    const select = page.locator(`#versionRow-${movie} select`)
    await expect(select).toBeEnabled()
    await expect(description(page, movie).locator('i')).toHaveText('markup')
    await expectNoScriptRan(page, 'version data')
    await expect(entryName(page, movie)).toHaveText(scriptName)
    await expect(select.locator('option').first()).toHaveText(scriptName)
})
