import { type Page } from '@playwright/test'
import { testShowEpisode } from '../lib/media'
import { groupEntries, listedIds, listEntries, openPreview, popupTitle, serverMessages } from '../lib/player'
import { expect, test } from '../lib/test'

async function showSeason2(page: Page): Promise<void> {
    await openPreview(page)
    await page.locator('#previewPopup .previewPopupTitle').click()
    await groupEntries(page).filter({ hasText: 'Season 2' }).click()
    await expect(popupTitle(page)).toHaveText('Season 2')
}

// The server sends LibraryChanged LibraryUpdateDuration seconds after the first change of a batch, 30 by default.
// The test media is read-only. An edit stands in for an added or removed episode: same server event, same message.
// Before the fix the browser and the server both kept the season's list for 5 min.
test('edited episode in another season: the next open lists it in its new place', async ({ page, jf, serverConfig, itemMetadata }) => {
    await serverConfig.set({ LibraryUpdateDuration: 1 })
    const [playing, edited] = await Promise.all([testShowEpisode(1, 4), testShowEpisode(2, 1)].map(p => jf.itemId(p)))
    const messages = serverMessages(page)

    await page.goto('/web/')
    await jf.play(page, playing)
    await showSeason2(page)
    expect((await listedIds(page))[1]).toBe(edited)
    await page.mouse.click(10, 10)
    await expect(page.locator('#previewPopup')).toHaveCount(0)

    await itemMetadata.set(edited, { Name: 'Edited Episode', IndexNumber: 9 })
    await expect.poll(() => messages.some(m => m.MessageType === 'LibraryChanged' && m.Data.ItemsUpdated.includes(edited)),
        { message: 'LibraryChanged for the edited episode' }).toBe(true)

    await showSeason2(page)
    await expect.poll(async () => (await listedIds(page)).at(-1), { message: 'edited episode last' }).toBe(edited)
    await expect(listEntries(page).last()).toContainText('Edited Episode')
})
