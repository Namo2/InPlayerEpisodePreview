import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin, pluginId } from '../lib/jellyfin'
import { testShowEpisode } from '../lib/media'
import { openPreview, popupTitle } from '../lib/player'
import { expect, test, tvLayout } from '../lib/test'

// The plugin's configuration page in the dashboard. dev is an admin.
// Changes made on the page get restored after the test: pluginConfig.set({}) arms that.

const checkboxes = [
    'enabledItemTypes-series', 'enabledItemTypes-movie', 'enabledItemTypes-boxset', 'enabledItemTypes-video',
    'blurDescription', 'blurThumbnail', 'onlyBlurUnwatched', 'showWatchedCount', 'showWatchProgress',
    'searchContainingCollections', 'displayMovieFolderSiblings', 'autoClosePreview', 'displayAdditionalVideoParts', 'showAlternateVersions',
    'minimalListViewOnMobile',
] as const

const defaults = {
    EnabledItemTypes: [28, 13, 35, 5],
    BlurDescription: false,
    BlurThumbnail: false,
    OnlyBlurUnwatched: false,
    ShowWatchedCount: true,
    ShowWatchProgress: true,
    ListView: 0,
    MinimalListViewOnMobile: false,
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
    ListView: 2,
    MinimalListViewOnMobile: true,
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
    searchContainingCollections: config.SearchContainingCollections,
    displayMovieFolderSiblings: config.DisplayMovieFolderSiblings,
    autoClosePreview: config.AutoClosePreview,
    displayAdditionalVideoParts: config.DisplayAdditionalVideoParts,
    showAlternateVersions: config.ShowAlternateVersions,
    minimalListViewOnMobile: config.MinimalListViewOnMobile,
})

/** Opens the page and waits until it shows the stored configuration. */
async function openConfigPage(page: Page, pageSize: string): Promise<void> {
    await page.goto('/web/#/configurationpage?name=InPlayerEpisodePreview')
    await expect(page.locator('#InPlayerEpisodePreviewForm')).toBeVisible()
    await expect(page.locator('#episodePageSize')).toHaveValue(pageSize)
}

/** Opens the tab that holds the field. Scrolled down, the dashboard's fixed header covers the tabs. */
async function showTabOf(page: Page, id: string): Promise<void> {
    const panel = await page.locator(`[data-panel]:has(#${id})`).getAttribute('data-panel')
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator(`.previewSettingsTab[data-tab="${panel}"]`).click()
}

/** emby-checkbox hides the input. The label takes the click. */
async function setCheckbox(page: Page, id: string, checked: boolean): Promise<void> {
    const input = page.locator(`#${id}`)
    if (await input.isChecked() === checked) return
    await showTabOf(page, id)
    await page.locator('label', { has: input }).click()
    await expect(input).toBeChecked({ checked })
}

async function selectOption(page: Page, id: string, value: string): Promise<void> {
    await showTabOf(page, id)
    await page.locator(`#${id}`).selectOption(value)
}

async function fill(page: Page, id: string, value: string): Promise<void> {
    await showTabOf(page, id)
    await page.locator(`#${id}`).fill(value)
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
    await expect(page.locator('#listView')).toHaveValue('2')
    await expect(page.locator('#watchCountDisplayMode')).toHaveValue('2')
    await expect(page.locator('#logLevel')).toHaveValue('3')
})

test('saving writes every field, item types as BaseItemKind values', async ({ page, jf, pluginConfig }) => {
    // Every field changes: defaults with Series and Video, saved as non-defaults with Movie and BoxSet.
    await pluginConfig.set({ ...defaults, EnabledItemTypes: [28, 35] })
    await openConfigPage(page, '10')

    const target = { ...nonDefault, EnabledItemTypes: [13, 5] }
    for (const [id, checked] of Object.entries(checkedIn(target)))
        await setCheckbox(page, id, checked)
    await selectOption(page, 'listView', '2')
    await selectOption(page, 'watchCountDisplayMode', '2')
    await selectOption(page, 'logLevel', '3')
    await fill(page, 'episodePageSize', '7')
    await save(page)

    await expect.poll(async () => (await storedConfig(jf)).EpisodePageSize, { message: 'saved' }).toBe(7)
    const after = await storedConfig(jf)
    expect({ ...after, EnabledItemTypes: sorted(after.EnabledItemTypes) }).toMatchObject({ ...target, EnabledItemTypes: [5, 13] })
})

test('empty page size saves as 10', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ EpisodePageSize: 7 })
    await openConfigPage(page, '7')
    await fill(page, 'episodePageSize', '')
    await save(page)
    await expect.poll(async () => (await storedConfig(jf)).EpisodePageSize, { message: 'saved' }).toBe(10)
})

// The page has no field for it, a save must keep it.
test('DisplayMissingEpisodes survives a save', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ DisplayMissingEpisodes: true, EpisodePageSize: 7 })
    await openConfigPage(page, '7')
    await fill(page, 'episodePageSize', '8')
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

// Settings preview: the popup's own code with sample data, beside the form.

const settingsPreview = (page: Page): Locator => page.locator('#settingsPreview')
const sampleEntries = (page: Page): Locator => settingsPreview(page).locator('.previewItemEntry')

// Properties that don't depend on the content. Sample data and test media differ in names, lengths and dates.
const styleProperties = ['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color', 'background-color',
    'padding', 'border-radius', 'box-shadow', 'display', 'flex-direction', 'align-items', 'opacity']
const styledParts: Record<string, string[]> = {
    // max-width: 90 % in the player, 90vw in the preview. Same value.
    '.previewPopup': ['width'],
    '.previewPopupTitle': [], '.previewPopupTitle h1': [], '.previewGroupWatchedCount': [], '.previewPopupScroller': ['max-height'],
    '.previewItemEntry': [], '.previewItemEntry-playing': [], '.previewItemTitle .actionSheetItemText': [], '.previewItemTitle > span': [],
    '.previewPlayStateButton': [], '.previewFavoriteButton': [], '.previewItemImageCard': [], '.cardScalable': [],
    '.previewItemDetails': [], '.mediaInfoItem': ['margin'], '.endsAt': [], '.previewItemDescription': [],
    '.itemProgressBar': ['height'], '.itemProgressBarForeground': [],
}

/** Computed styles of the popup's parts. The first match of each part counts. */
const popupStyles = (popup: Locator): Promise<Record<string, Record<string, string>>> => popup.evaluate((root, { parts, common }) =>
    Object.fromEntries(Object.entries(parts).map(([selector, extra]) => {
        const element = root.matches(selector) ? root : root.querySelector(selector)
        if (!element) return [selector, { missing: 'yes' }]
        const style = getComputedStyle(element)
        return [selector, Object.fromEntries([...common, ...extra].map(property => [property, style.getPropertyValue(property)]))]
    })), { parts: styledParts, common: styleProperties })

async function openWithPreview(page: Page, pageSize: string = '10'): Promise<void> {
    await openConfigPage(page, pageSize)
    await expect(sampleEntries(page)).toHaveCount(6)
}

// A fresh dashboard lacks some of jellyfin-web's CSS that the player loads. The preview brings it.
test('preview: same styles as the popup in the player, same width', async ({ page, jf, pluginConfig }, testInfo) => {
    await pluginConfig.set({ ...defaults })
    const [playing, next] = await Promise.all([testShowEpisode(1, 2), testShowEpisode(1, 3)].map(p => jf.itemId(p)))
    // A progress bar on an entry that doesn't play
    await jf.setPosition(next, 20)
    try {
        await page.goto('/web/')
        await jf.play(page, playing)
        await openPreview(page)
        const playerPopup = page.locator('#previewPopup .previewPopup')
        await playerPopup.screenshot({ path: testInfo.outputPath('player-popup.png') })
        const player = await popupStyles(playerPopup)

        // Fresh document: a hash change keeps the player's CSS
        await page.goto('about:blank')
        await openWithPreview(page)
        const previewPopup = settingsPreview(page).locator('.previewPopup')
        await previewPopup.screenshot({ path: testInfo.outputPath('settings-preview.png') })
        await page.screenshot({ path: testInfo.outputPath('config-page.png') })
        expect(await popupStyles(previewPopup)).toEqual(player)
    } finally {
        await jf.setPlayed(next, false)
    }
})

test('preview follows the form before saving', async ({ page, jf, pluginConfig }) => {
    await pluginConfig.set({ ...defaults })
    await openWithPreview(page)
    // Normal view
    await expect(settingsPreview(page).locator('.previewListItem-sideBySide')).toHaveCount(6)
    await expect(settingsPreview(page).locator('.previewItemEntry-playing')).toHaveCount(1)

    await selectOption(page, 'listView', '2')
    await expect(settingsPreview(page).locator('.previewPlayButton')).toHaveCount(6)
    await expect(settingsPreview(page).locator('.previewListItemContent:not(.hide)')).toHaveCount(1)
    await selectOption(page, 'listView', '1')
    await expect(settingsPreview(page).locator('.previewListItemContent:not(.hide)')).toHaveCount(6)
    await expect(settingsPreview(page).locator('.previewListItem-sideBySide')).toHaveCount(0)

    await expect(settingsPreview(page).locator('.itemProgressBar')).not.toHaveCount(0)
    await setCheckbox(page, 'showWatchProgress', false)
    await expect(settingsPreview(page).locator('.itemProgressBar')).toHaveCount(0)

    await setCheckbox(page, 'showWatchedCount', false)
    await expect(settingsPreview(page).locator('.previewGroupWatchedCount')).toHaveCount(0)

    await expect(settingsPreview(page).locator('.previewVersionRow')).toHaveCount(1)
    await setCheckbox(page, 'showAlternateVersions', false)
    await expect(settingsPreview(page).locator('.previewVersionRow')).toHaveCount(0)

    // Two of the six sample entries are played
    await setCheckbox(page, 'blurThumbnail', true)
    await expect(settingsPreview(page).locator('.previewItemImage.blur')).toHaveCount(6)
    await setCheckbox(page, 'onlyBlurUnwatched', true)
    await expect(settingsPreview(page).locator('.previewItemImage.blur')).toHaveCount(4)

    expect(await storedConfig(jf), 'nothing saved').toMatchObject({ ListView: 0, ShowWatchProgress: true, BlurThumbnail: false })
})

test('preview starts nothing and changes no user data', async ({ page, pluginConfig }) => {
    await pluginConfig.set({ ...defaults })
    await openWithPreview(page)
    const requests: string[] = []
    page.on('request', request => {
        if (/\/(Sessions|UserPlayedItems|PlayedItems|UserFavoriteItems|FavoriteItems)\b|\/InPlayerPreview\/(Items|Users\/[^/]+\/[^/]+\/SourceCollection)/.test(request.url())) requests.push(`${request.method()} ${request.url()}`)
    })

    const entry = sampleEntries(page).nth(3)
    await entry.locator('.previewCardOverlay').hover()
    await entry.locator('.previewStartButton').click()
    await entry.locator('.previewPlayStateButton').click()
    await entry.locator('.previewFavoriteButton').click()
    await entry.locator('.previewVersionPlayButton').click()
    await page.waitForTimeout(1000)

    expect(requests).toEqual([])
    await expect(sampleEntries(page)).toHaveCount(6)
})

test('preview: the title opens the group list, a group shows its entries, the badge cycles its format', async ({ page, pluginConfig }) => {
    await pluginConfig.set({ ...defaults, WatchCountDisplayMode: 0 })
    await openWithPreview(page)
    const title = settingsPreview(page).locator('.previewPopupTitle')
    await expect(title.locator('h1')).toHaveText('Season 2')
    await expect(title.locator('.previewGroupWatchedCount')).toHaveText('2/6 watched')
    await title.locator('.previewGroupWatchedCount').click()
    await expect(title.locator('.previewGroupWatchedCount')).not.toHaveText('2/6 watched')
    await expect(sampleEntries(page)).toHaveCount(6)

    await title.locator('h1').click()
    // The entry takes the click, its title button lets it through
    const groups = settingsPreview(page).locator('.previewListItem:has(.previewGroupListItemTitle)')
    await expect(groups).toHaveCount(3)
    await groups.filter({ hasText: 'Season 1' }).click()
    await expect(title.locator('h1')).toHaveText('Season 1')
    await expect(sampleEntries(page)).toHaveCount(4)
})

// The preview renders with the player's list code. In the player, that code moves the focus into the popup in the TV layout.
test('TV layout: a changed setting keeps the focus in the form', { tag: tvLayout }, async ({ page, pluginConfig }) => {
    await pluginConfig.set({ ...defaults })
    await openWithPreview(page)
    await showTabOf(page, 'showWatchProgress')
    const checkbox = page.locator('#showWatchProgress')

    await checkbox.focus()
    await page.keyboard.press('Space')
    await expect(settingsPreview(page).locator('.itemProgressBar')).toHaveCount(0)
    // Negative check: the preview renders again after the change, a focus move would come right after.
    await page.waitForTimeout(1000)
    await expect(checkbox).toBeFocused()
})
