import { type Page } from '@playwright/test'
import { ticksPerSecond } from '../lib/jellyfin'
import { testShowEpisode } from '../lib/media'
import { openPreview, thumbnail } from '../lib/player'
import { expect, test } from '../lib/test'

// Item data the test media doesn't have (mock). Season 2 of Test Show, 2x01 plays.

async function patchGroupItems(page: Page, patches: Record<string, object>): Promise<void> {
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string }) => ({ ...item, ...patches[item.Id] }))
        await route.fulfill({ response, json: body })
    })
}

const details = (page: Page, itemId: string) => page.locator(`#item-${itemId}-details`)

test('entry without a runtime (mock): no NaN in the details row', async ({ page, jf }) => {
    test.fail(true, 'Known bug: ItemDetails shows a missing RunTimeTicks as "NaNm" and "Ends at NaN:NaN".')
    const entry = await jf.itemId(testShowEpisode(2, 2))
    await patchGroupItems(page, { [entry]: { RunTimeTicks: undefined } })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(2, 1)))
    await openPreview(page)

    await expect(details(page, entry)).toBeAttached()
    await expect(details(page, entry)).not.toContainText('NaN')
    await expect(details(page, entry)).not.toContainText('undefined')
})

test('runtime of a day or more (mock): the days stay in the runtime', async ({ page, jf }) => {
    test.fail(true, 'Known bug: formatRunTime takes the hours % 24. 25 h shows as "1h 0m".')
    const entry = await jf.itemId(testShowEpisode(2, 3))
    await patchGroupItems(page, { [entry]: { RunTimeTicks: 25 * 3600 * ticksPerSecond } })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(2, 1)))
    await openPreview(page)

    // jellyfin-web shows "25h 0m".
    await expect(details(page, entry)).toContainText(/\b(25h|1d)\b/)
})

test('entry without an image (mock): no image request with tag=undefined', async ({ page, jf }) => {
    test.fail(true, 'Known bug: the image URL takes PrimaryImageTag as is, also when it is missing.')
    const entry = await jf.itemId(testShowEpisode(2, 4))
    await patchGroupItems(page, { [entry]: { PrimaryImageTag: undefined } })
    const undefinedTags: string[] = []
    page.on('request', request => {
        if (request.url().includes('tag=undefined')) undefinedTags.push(request.url())
    })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(2, 1)))
    await openPreview(page)

    // Hidden entries load no background image. Expanded, it does.
    await page.locator(`#item-${entry} .previewItemContainer`).click()
    await expect(thumbnail(page, entry)).toBeVisible()
    await page.waitForTimeout(1000)
    expect(undefinedTags).toEqual([])
    await expect(thumbnail(page, entry)).not.toHaveAttribute('style', /tag=undefined/)
})
