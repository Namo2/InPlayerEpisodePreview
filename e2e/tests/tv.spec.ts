import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { flatShowEpisode, testShowEpisode, versionMovie } from '../lib/media'
import { entryTitle, groupEntries, listEntries, ListView, openPreviewWithRemote, osdBottom, playButton, popupTitle, showOsd } from '../lib/player'
import { expect, minimalView, test, tvLayout } from '../lib/test'

// jellyfin-web's TV layout, driven by keyboard like a remote: arrow keys move the focus, Enter clicks, Escape is back.
// jellyfin-web maps Escape to back only in the TV layout (keyboardNavigation.js, 10.10, 10.11, Jellyfin v12).

const tv = { tag: tvLayout }

/** Plays episode 2 of Flat Show's season 2 (4 episodes) and opens the popup with Enter. Returns the playing id. */
async function playAndOpen(page: Page, jf: Jellyfin): Promise<string> {
    const playing = await jf.itemId(flatShowEpisode(2, 2))
    await page.goto('/web/')
    await jf.play(page, playing)
    await openPreviewWithRemote(page)
    await expect(listEntries(page)).toHaveCount(4)
    return playing
}

const playingGroupTitle = (page: Page): Locator => page.locator('#popupContentContainer [id^="group-"]:has(.check) .previewItemTitle')

/** Leaves the focus nowhere, like after the focused element got removed. */
const dropFocus = (page: Page): Promise<void> => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

/**
 * Expects a style property of the target to change when it gets the focus. Saves a screenshot of the popup.
 * jellyfin-web's focus styles, same on 10.10, 10.11 and Jellyfin v12: show-focus buttons scale to 1.3,
 * .listItem gets a background, the select a colored border.
 */
async function expectFocusStyle(page: Page, target: Locator, property: string, screenshot: string): Promise<void> {
    await dropFocus(page)
    // Focus changes start transitions. Read the style after they end.
    const settled = (): Promise<string> => target.evaluate(async (element, name) => {
        await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => undefined)))
        return getComputedStyle(element).getPropertyValue(name)
    }, property)
    const unfocused = await settled()
    await target.focus()
    await expect(target).toBeFocused()
    await expect.poll(settled, { message: `${property} with the focus` }).not.toBe(unfocused)
    await page.locator('#popupFocusContainer').screenshot({ path: test.info().outputPath(`focus-${screenshot}.png`) })
}

/** Switches to the TV layout in jellyfin-web's display settings. Without a reload, jellyfin-web scrolls no focused element into view. */
async function switchToTvLayout(page: Page, jf: Jellyfin): Promise<void> {
    await page.goto(`/web/#/mypreferencesdisplay?userId=${jf.provision.userId}`)
    await page.locator('[aria-labelledby~="display-settings-layout-label"]').click()
    await page.getByRole('option', { name: 'TV', exact: true }).click()
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.locator('html')).toHaveClass(/layout-tv/)
}

/** Gives the item a description long enough for "Show more". */
async function mockLongDescription(page: Page, itemId: string): Promise<void> {
    await page.route(/\/InPlayerPreview\/Users\/[^/]+\/Groups\/[^/]+\/Items/, async route => {
        const response = await route.fetch()
        const body = await response.json()
        body.Items = body.Items.map((item: { Id: string }) => item.Id !== itemId ? item : { ...item, Description: 'A long plot. '.repeat(80) })
        await route.fulfill({ response, json: body })
    })
}

test('Enter on the OSD button opens the popup, the playing entry gets the focus', tv, async ({ page, jf }) => {
    const playing = await playAndOpen(page, jf)

    await expect(entryTitle(page, playing)).toBeFocused()
})

// jellyfin-web makes its OSD icons bigger in the TV layout, more so on a TV
test('the OSD button is as big as the OSD buttons next to it', tv, async ({ page, jf }) => {
    await page.goto('/web/')
    await jf.play(page, await jf.itemId(flatShowEpisode(2, 2)))
    await showOsd(page)
    const size = async (button: Locator): Promise<number[]> => {
        const box = (await button.boundingBox())!
        return [Math.round(box.width), Math.round(box.height)]
    }
    const osd = page.locator('[data-type="video-osd"]:not(.hide)')
    await expect(osd.locator('#popupPreviewButton')).toBeVisible()

    expect(await size(osd.locator('#popupPreviewButton'))).toEqual(await size(osd.locator('.btnUserRating')))
})

test('Escape closes the popup, the player stays, the OSD button gets the focus back', tv, async ({ page, jf }) => {
    const playing = await playAndOpen(page, jf)
    await entryTitle(page, playing).focus()

    await page.keyboard.press('Escape')
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    // Negative check: jellyfin-web's back would leave the player right away.
    await page.waitForTimeout(1000)
    expect(page.url(), 'still in the player').toMatch(/\/video/)
    await expect(page.locator('#popupPreviewButton')).toBeFocused()
})

test('Escape with the focus outside the popup closes the popup, not the player', tv, async ({ page, jf }) => {
    await playAndOpen(page, jf)
    await dropFocus(page)

    await page.keyboard.press('Escape')
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    // Negative check: jellyfin-web's back would leave the player right away.
    await page.waitForTimeout(1000)
    expect(page.url(), 'still in the player').toMatch(/\/video/)
})

test('focus outside the popup comes back with the next arrow key', tv, async ({ page, jf }) => {
    const playing = await playAndOpen(page, jf)
    await dropFocus(page)

    await page.keyboard.press('ArrowDown')
    await expect(entryTitle(page, playing)).toBeFocused()
})

test('ArrowUp from the first entry reaches the group switch, the group list opens with the focus on the playing group', tv, async ({ page, jf }) => {
    await playAndOpen(page, jf)
    await entryTitle(page, await jf.itemId(flatShowEpisode(2, 1))).focus()

    await page.keyboard.press('ArrowUp')
    await expect(page.locator('#popupTitleSwitchIcon')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Season 1', 'Season 2'])
    await expect(playingGroupTitle(page)).toBeFocused()
})

test('Escape in the group list goes back to the playing group', tv, async ({ page, jf }) => {
    const playing = await playAndOpen(page, jf)
    await popupTitle(page).click()
    await playingGroupTitle(page).focus()

    await page.keyboard.press('Escape')
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(listEntries(page)).toHaveCount(4)
    await expect(entryTitle(page, playing)).toBeFocused()
    expect(page.url(), 'still in the player').toMatch(/\/video/)
})

test('TV layout switched on in the display settings: the list scrolls the focused entry into view', async ({ page, jf, server }) => {
    test.skip(server !== '12', 'The display settings page of 10.10 and 10.11 has other controls.')
    await switchToTvLayout(page, jf)
    // Season 2 lists the special that airs before its first episode above it. The popup scrolls the playing entry to the top.
    await jf.play(page, await jf.itemId(testShowEpisode(2, 1)))
    await openPreviewWithRemote(page)
    await expect(listEntries(page)).toHaveCount(6)

    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown']) {
        await page.keyboard.press(key)
        await expect(page.locator('#popupContentContainer :focus'), `focus in view after ${key}`).toBeInViewport()
    }
})

for (const view of ['Normal', 'Stacked', 'Minimal'] as const) {
    test(`${view}: left and right keep the focus inside the entry`, tv, async ({ page, jf, pluginConfig }) => {
        await pluginConfig.set({ ListView: ListView[view] })
        const playing = await playAndOpen(page, jf)
        const focusInEntry = page.locator(`.previewItemEntry[data-id="${playing}"] :focus`)
        await entryTitle(page, playing).focus()

        for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']) {
            await page.keyboard.press(key)
            await expect(focusInEntry, `focus inside the entry after ${key}`).toHaveCount(1)
        }
    })
}

test('Normal: ArrowLeft from a title reaches the start overlay, Enter starts that entry', tv, async ({ page, jf }) => {
    await playAndOpen(page, jf)
    const other = await jf.itemId(flatShowEpisode(2, 3))
    const entry = page.locator(`.previewItemEntry[data-id="${other}"]`)
    await entryTitle(page, other).focus()

    await page.keyboard.press('ArrowLeft')
    await expect(entry.locator('.previewStartButton')).toBeFocused()
    // jellyfin-web shows a card's overlay on hover, 10.11 and Jellyfin v12 also on focus-within. The mouse doesn't move in this test.
    await expect(entry.locator('.previewCardOverlay')).toHaveCSS('opacity', '1')
    await expect(entry.locator('.previewStartButton')).toHaveCSS('opacity', '1')

    await page.keyboard.press('Enter')
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(other)
})

test('Minimal: Enter on a title opens its entry, ArrowRight reaches its ▶', { tag: [tvLayout, minimalView] }, async ({ page, jf }) => {
    await playAndOpen(page, jf)
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await entryTitle(page, other).focus()

    await page.keyboard.press('Enter')
    await expect(page.locator(`.previewItemEntry[data-id="${other}"] .previewListItemContent`)).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(playButton(page, other)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(other)
})

// The native picker of a <select> can't be driven here. selectOption stands in for it.
test('the version select and its start button are reachable with arrow keys', tv, async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    await page.goto('/web/')
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreviewWithRemote(page)
    const entry = page.locator(`.previewItemEntry[data-id="${movie}"]`)
    const select = entry.locator('.previewVersionRow select')
    await expect(select).toBeEnabled()

    await entry.locator('.previewPlayStateButton').focus()
    await page.keyboard.press('ArrowDown')
    await expect(select).toBeFocused()
    const fourK = (await select.locator('option', { hasText: '4K' }).getAttribute('value'))!
    await select.selectOption(fourK)
    await page.keyboard.press('ArrowRight')
    await expect(entry.locator('.previewVersionRow .previewVersionPlayButton')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await jf.session(page)).PlayState?.MediaSourceId, { message: 'playing version' }).toBe(fourK)
})

test('the OSD stays while the popup is open, hides again once it closed', tv, async ({ page, jf }) => {
    const playing = await playAndOpen(page, jf)
    // The OSD hides 3 s after the last key or click, unless a dialog is open at that input. Enter came before the popup.
    await page.waitForTimeout(4000)
    await expect(osdBottom(page)).not.toHaveClass(/videoOsdBottom-hidden/)

    await entryTitle(page, playing).focus()
    await page.keyboard.press('Escape')
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect(osdBottom(page)).toHaveClass(/videoOsdBottom-hidden/, { timeout: 8000 })
})

test('Normal: the title and the buttons of an entry show the focus (mock)', tv, async ({ page, jf }) => {
    const other = await jf.itemId(flatShowEpisode(2, 3))
    await mockLongDescription(page, other)
    await playAndOpen(page, jf)
    const entry = page.locator(`.previewItemEntry[data-id="${other}"]`)
    await expect(entry.locator('.previewItemReadMoreButton')).toBeVisible()

    await expectFocusStyle(page, page.locator('#popupTitleSwitchIcon'), 'transform', 'group-switch')
    await expectFocusStyle(page, entryTitle(page, other), 'background-color', 'title')
    await expectFocusStyle(page, entry.locator('.previewStartButton'), 'transform', 'start')
    await expectFocusStyle(page, entry.locator('.previewPlayStateButton'), 'transform', 'played')
    await expectFocusStyle(page, entry.locator('.previewFavoriteButton'), 'transform', 'favorite')
    await expectFocusStyle(page, entry.locator('.previewItemReadMoreButton'), 'background-color', 'show-more')
})

test('Minimal: the ▶ in the title row shows the focus', { tag: [tvLayout, minimalView] }, async ({ page, jf }) => {
    await playAndOpen(page, jf)

    await expectFocusStyle(page, playButton(page, await jf.itemId(flatShowEpisode(2, 3))), 'transform', 'minimal-play')
})

test('the entries of the group list show the focus', tv, async ({ page, jf }) => {
    await playAndOpen(page, jf)
    await page.locator('#popupTitleSwitchIcon').focus()
    await page.keyboard.press('Enter')
    await expect(groupEntries(page)).toHaveCount(2)

    await expectFocusStyle(page, groupEntries(page).filter({ hasText: 'Season 1' }).locator('.previewItemTitle'), 'background-color', 'group')
})

test('the version select and its switch button show the focus', tv, async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    await page.goto('/web/')
    await jf.play(page, movie, { mediaSourceId: movie })
    await openPreviewWithRemote(page)
    const row = page.locator(`.previewItemEntry[data-id="${movie}"] .previewVersionRow`)
    const select = row.locator('select')
    await expect(select).toBeEnabled()

    await expectFocusStyle(page, select, 'border-top-color', 'version-select')
    // The switch button is disabled while the playing version is selected.
    await select.selectOption((await select.locator('option', { hasText: '4K' }).getAttribute('value'))!)
    await expectFocusStyle(page, row.locator('.previewVersionPlayButton'), 'transform', 'version-switch')
})
