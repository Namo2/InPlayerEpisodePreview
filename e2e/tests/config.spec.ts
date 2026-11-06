import { type Page } from '@playwright/test'
import { type Jellyfin, pluginId } from '../lib/jellyfin'
import { testShowEpisode } from '../lib/media'
import { openPreview, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

// The plugin's configuration page in the dashboard. dev is an admin.
// Changes made on the page get restored after the test: pluginConfig.set({}) arms that.

const checkboxes = [
    'enabledItemTypes-series', 'enabledItemTypes-movie', 'enabledItemTypes-boxset', 'enabledItemTypes-video',
    'blurDescription', 'blurThumbnail', 'onlyBlurUnwatched', 'showWatchedCount', 'showWatchProgress', 'expandAllItems',
    'searchContainingCollections', 'displayMovieFolderSiblings', 'autoClosePreview', 'displayAdditionalVideoParts', 'showAlternateVersions',
] as const

const defaults = {
    EnabledItemTypes: [28, 13, 35, 5],
    BlurDescription: false,
    BlurThumbnail: false,
    OnlyBlurUnwatched: false,
    ShowWatchedCount: true,
    ShowWatchProgress: true,
    ExpandAllItems: false,
    ExpandedItemLayout: 1,
    WatchCountDisplayMode: 1,
    SearchContainingCollections: true,
    DisplayMovieFolderSiblings: false,
    AutoClosePreview: true,
    DisplayAdditionalVideoParts: true,
    ShowAlternateVersions: true,
    EpisodePageSize: 10,
    LogLevel: 2,
}

/** Every field away from its default. Item types: Series and Video only. */
const nonDefault: typeof defaults = {
    EnabledItemTypes: [28, 35],
    BlurDescription: true,
    BlurThumbnail: true,
    OnlyBlurUnwatched: true,
    ShowWatchedCount: false,
    ShowWatchProgress: false,
    ExpandAllItems: true,
    ExpandedItemLayout: 0,
    WatchCountDisplayMode: 2,
    SearchContainingCollections: false,
    DisplayMovieFolderSiblings: true,
    AutoClosePreview: false,
    DisplayAdditionalVideoParts: false,
    ShowAlternateVersions: false,
    EpisodePageSize: 7,
    LogLevel: 3,
}

const checkedIn = (config: typeof nonDefault): Record<typeof checkboxes[number], boolean> => ({
    'enabledItemTypes-series': config.EnabledItemTypes.includes(28),
    'enabledItemTypes-movie': config.EnabledItemTypes.includes(13),
    'enabledItemTypes-boxset': config.EnabledItemTypes.includes(5),
    'enabledItemTypes-video': config.EnabledItemTypes.includes(35),
    blurDescription: config.BlurDescription,
    blurThumbnail: config.BlurThumbnail,
    onlyBlurUnwatched: config.OnlyBlurUnwatched,
    showWatchedCount: config.ShowWatchedCount,
    showWatchProgress: config.ShowWatchProgress,
    expandAllItems: config.ExpandAllItems,
    searchContainingCollections: config.SearchContainingCollections,
    displayMovieFolderSiblings: config.DisplayMovieFolderSiblings,
    autoClosePreview: config.AutoClosePreview,
    displayAdditionalVideoParts: config.DisplayAdditionalVideoParts,
    showAlternateVersions: config.ShowAlternateVersions,
})

/** Opens the page and waits until it shows the stored configuration. */
async function openConfigPage(page: Page, pageSize: string): Promise<void> {
    await page.goto('/web/#/configurationpage?name=InPlayerEpisodePreview')
    await expect(page.locator('#InPlayerEpisodePreviewForm')).toBeVisible()
    await expect(page.locator('#episodePageSize')).toHaveValue(pageSize)
}

/** emby-checkbox hides the input. The label takes the click. */
async function setCheckbox(page: Page, id: string, checked: boolean): Promise<void> {
    const input = page.locator(`#${id}`)
    if (await input.isChecked() !== checked) await page.locator('label', { has: input }).click()
    await expect(input).toBeChecked({ checked })
}

async function save(page: Page): Promise<void> {
    await page.locator('#InPlayerEpisodePreviewForm button[type="submit"]').click()
}

const storedConfig = (jf: Jellyfin): Promise<Record<string, unknown>> => jf.api('GET', `/Plugins/${pluginId}/Configuration`)
const sorted = (types: unknown): number[] => [...types as number[]].sort((a, b) => a - b)

test('shows the stored value of every field', async ({ page, pluginConfig }) => {
    await pluginConfig.set(nonDefault)
    await openConfigPage(page, '7')

    for (const [id, checked] of Object.entries(checkedIn(nonDefault)))
        await expect(page.locator(`#${id}`), id).toBeChecked({ checked })
    await expect(page.locator('#expandedItemLayout')).toHaveValue('0')
    await expect(page.locator('#watchCountDisplayMode')).toHaveValue('2')
    await expect(page.locator('#logLevel')).toHaveValue('3')
    await expect(page.locator('#expandedItemLayoutContainer')).toBeVisible()
})

test('saving writes every field, item types as BaseItemKind values', async ({ page, jf, pluginConfig }) => {
    // Every field changes: defaults with Series and Video, saved as non-defaults with Movie and BoxSet.
    await pluginConfig.set({ ...defaults, EnabledItemTypes: [28, 35] })
    await openConfigPage(page, '10')

    const target = { ...nonDefault, EnabledItemTypes: [13, 5] }
    for (const [id, checked] of Object.entries(checkedIn(target)))
        await setCheckbox(page, id, checked)
    await page.locator('#expandedItemLayout').selectOption('0')
    await page.locator('#watchCountDisplayMode').selectOption('2')
    await page.locator('#logLevel').selectOption('3')
    await page.locator('#episodePageSize').fill('7')
    await save(page)

    await expect.poll(async () => (await storedConfig(jf)).EpisodePageSize, { message: 'saved' }).toBe(7)
    const after = await storedConfig(jf)
    expect({ ...after, EnabledItemTypes: sorted(after.EnabledItemTypes) }).toMatchObject({ ...target, EnabledItemTypes: [5, 13] })
})

test('layout select shows only with "Show all entries expanded"', async ({ page, pluginConfig }) => {
    await pluginConfig.set({ ExpandAllItems: false, EpisodePageSize: 10 })
    await openConfigPage(page, '10')
    const layout = page.locator('#expandedItemLayoutContainer')
    await expect(layout).toBeHidden()

    await setCheckbox(page, 'expandAllItems', true)
    await expect(layout).toBeVisible()
    await setCheckbox(page, 'expandAllItems', false)
    await expect(layout).toBeHidden()
})

test('empty page size saves as 10', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 7 })
    await openConfigPage(page, '7')
    await page.locator('#episodePageSize').fill('')
    await save(page)
    await expect.poll(async () => (await storedConfig(jf)).EpisodePageSize, { message: 'saved' }).toBe(10)
})

// The page has no field for it, a save must keep it.
test('DisplayMissingEpisodes survives a save', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ DisplayMissingEpisodes: true, EpisodePageSize: 7 })
    await openConfigPage(page, '7')
    await page.locator('#episodePageSize').fill('8')
    await save(page)
    await expect.poll(async () => (await storedConfig(jf)).EpisodePageSize, { message: 'saved' }).toBe(8)
    expect((await storedConfig(jf)).DisplayMissingEpisodes).toBe(true)
})

test('a saved setting applies in the popup after a reload', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ShowWatchedCount: true, EpisodePageSize: 10 })
    await openConfigPage(page, '10')
    await setCheckbox(page, 'showWatchedCount', false)
    await save(page)
    await expect.poll(async () => (await storedConfig(jf)).ShowWatchedCount, { message: 'saved' }).toBe(false)

    await page.goto('/web/')
    await jf.play(page, await jf.itemId(testShowEpisode(1, 4)))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(page.locator('#popupFocusContainer .previewGroupWatchedCount')).toHaveCount(0)
})
