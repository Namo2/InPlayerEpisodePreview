import { collectionMovie, testShowEpisode } from '../lib/media'
import { expectNoPreviewButton, openPreview } from '../lib/player'
import { expect, test } from '../lib/test'

// BaseItemKind values, as stored in EnabledItemTypes. Default: Series, Movie (13), Video, BoxSet.
const series = 28
const video = 35
const boxSet = 5

test('item type not enabled: no OSD button, enabled types still get it', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EnabledItemTypes: [series, video, boxSet] })
    await page.goto('/web/')

    const movieId = await jf.itemId(collectionMovie('A'))
    const movieType = page.waitForResponse(r => r.url().includes(`/Items/${movieId}/PreviewItemType`))
    await jf.play(page, movieId)
    expect(await (await movieType).json()).toBe('Movie')
    await expectNoPreviewButton(page)

    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
})
