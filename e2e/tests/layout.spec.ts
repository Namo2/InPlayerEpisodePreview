import { flatShowEpisode, longShowEpisode } from '../lib/media'
import { isSelected, listEntries, openPreview, scrollList } from '../lib/player'
import { expect, test } from '../lib/test'

const SideBySide = 1
const DefaultLayout = 0

const expanded = '#popupContentContainer .previewListItemContent:not(.hide)'
const collapsed = '#popupContentContainer .previewListItemContent.hide'
const sideBySide = '#popupContentContainer .previewListItem-sideBySide'
const titleInColumn = '#popupContentContainer .previewItemDescriptionColumn .previewItemTitle'
const anyPlayButton = '#popupContentContainer [id^="playButton-"]'

test('ExpandAllItems off (default): only the clicked entry is open, layout setting has no effect', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ExpandedItemLayout: SideBySide })
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(isSelected(page, playing)).toBeAttached()
    await expect(page.locator(expanded)).toHaveCount(1)
    await expect(page.locator(collapsed)).toHaveCount(3)
    await expect(page.locator(sideBySide)).toHaveCount(0)
    await expect(page.locator(anyPlayButton)).toHaveCount(4)

    await page.locator(`#item-${other}`).click()
    await expect(isSelected(page, other)).toBeAttached()
    await expect(isSelected(page, playing)).toHaveCount(0)
    await expect(page.locator(expanded)).toHaveCount(1)
})

test('ExpandAllItems, side by side: all open, title beside the image, playing entry selected', async ({ page, jf, pluginConfig }, testInfo) => {
    await pluginConfig.set({ ExpandAllItems: true, ExpandedItemLayout: SideBySide })
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(page.locator(expanded)).toHaveCount(4)
    await expect(page.locator(collapsed)).toHaveCount(0)
    await expect(page.locator(sideBySide)).toHaveCount(4)
    await expect(page.locator(titleInColumn)).toHaveCount(4)
    await expect(isSelected(page, playing)).toBeAttached()
    await page.screenshot({ path: testInfo.outputPath('side-by-side.png') })

    // Nothing left to toggle. A click must not move the selection or collapse anything.
    await page.locator(`#item-${other} .previewItemDescription`).click({ position: { x: 1, y: 1 } })
    await page.locator(`#item-${other} .previewItemContainer`).click()
    await expect(isSelected(page, playing)).toBeAttached()
    await expect(isSelected(page, other)).toHaveCount(0)
    await expect(page.locator(expanded)).toHaveCount(4)
})

test('ExpandAllItems, default layout: all open, title above the image', async ({ page, jf, pluginConfig }, testInfo) => {
    await pluginConfig.set({ ExpandAllItems: true, ExpandedItemLayout: DefaultLayout })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
    await openPreview(page)

    await expect(page.locator(expanded)).toHaveCount(4)
    await expect(page.locator(sideBySide)).toHaveCount(0)
    await expect(page.locator(titleInColumn)).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('expanded-default.png') })
})

test('ExpandAllItems: no play button in the title row, the thumbnail overlay starts an entry', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ExpandAllItems: true })
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreview(page)

    await expect(page.locator(anyPlayButton)).toHaveCount(0)
    await expect(page.locator(`#cardOverlay-${playing}`)).toBeHidden()

    // The overlay lies on top of the thumbnail.
    await page.locator(`#cardOverlay-${other}`).hover()
    await page.locator(`#start-item-${other}`).click()
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(other)
})

test('ExpandAllItems: long season still loads the next page on scroll', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ExpandAllItems: true })
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(longShowEpisode(1)))
    await openPreview(page)

    await expect(listEntries(page)).toHaveCount(20)
    await scrollList(page, 'end')
    await expect(listEntries(page)).toHaveCount(25)
    await expect(page.locator(collapsed)).toHaveCount(0)
})
