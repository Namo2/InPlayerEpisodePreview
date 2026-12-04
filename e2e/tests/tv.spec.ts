import { type Locator, type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { flatShowEpisode, versionMovie } from '../lib/media'
import { entryTitle, groupEntries, listEntries, ListView, openPreviewWithRemote, osdBottom, playButton, popupTitle } from '../lib/player'
import { expect, minimalView, test, tvLayout } from '../lib/test'

// jellyfin-web's TV layout, driven by keyboard like a remote: arrow keys move the focus, Enter clicks, Escape is back.
// jellyfin-web maps Escape to back only in the TV layout (keyboardNavigation.js, 10.10, 10.11, Jellyfin v12).

const tv = { tag: tvLayout }
const prTvNavigation = 'Comes with PR #101 (gamepad and TV navigation)'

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

test('Enter on the OSD button opens the popup, the playing entry gets the focus', tv, async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    const playing = await playAndOpen(page, jf)

    await expect(entryTitle(page, playing)).toBeFocused()
})

test('Escape closes the popup, the player stays, the OSD button gets the focus back', tv, async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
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
    test.fail(true, 'Open, also with PR #101 (code read): its focus hold catches only Enter and arrow keys. Back reaches jellyfin-web, which leaves the player')
    await playAndOpen(page, jf)
    await dropFocus(page)

    await page.keyboard.press('Escape')
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    // Negative check: jellyfin-web's back would leave the player right away.
    await page.waitForTimeout(1000)
    expect(page.url(), 'still in the player').toMatch(/\/video/)
})

test('focus outside the popup comes back with the next arrow key', tv, async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    const playing = await playAndOpen(page, jf)
    await dropFocus(page)

    await page.keyboard.press('ArrowDown')
    await expect(entryTitle(page, playing)).toBeFocused()
})

test('ArrowUp from the first entry reaches the group switch, the group list opens with the focus on the playing group', tv, async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    await playAndOpen(page, jf)
    await entryTitle(page, await jf.itemId(flatShowEpisode(2, 1))).focus()

    await page.keyboard.press('ArrowUp')
    await expect(page.locator('#popupTitleSwitchIcon')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(groupEntries(page).locator('.actionSheetItemText')).toHaveText(['Season 1', 'Season 2'])
    await expect(playingGroupTitle(page)).toBeFocused()
})

test('Escape in the group list goes back to the playing group', tv, async ({ page, jf }) => {
    test.fail(true, prTvNavigation)
    const playing = await playAndOpen(page, jf)
    await popupTitle(page).click()
    await playingGroupTitle(page).focus()

    await page.keyboard.press('Escape')
    await expect(popupTitle(page)).toHaveText('Season 2')
    await expect(listEntries(page)).toHaveCount(4)
    await expect(entryTitle(page, playing)).toBeFocused()
    expect(page.url(), 'still in the player').toMatch(/\/video/)
})

for (const view of ['Normal', 'Stacked', 'Minimal'] as const) {
    test(`${view}: left and right keep the focus inside the entry`, tv, async ({ page, jf, pluginConfig }) => {
        test.fail(view === 'Minimal', `${prTvNavigation}. ArrowRight from the playing title goes to the ▶ of the entry above, its own ▶ is disabled`)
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
    test.fail(true, prTvNavigation)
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
    test.fail(true, prTvNavigation)
    const playing = await playAndOpen(page, jf)
    // The OSD hides 3 s after the last key or click, unless a dialog is open at that input. Enter came before the popup.
    await page.waitForTimeout(4000)
    await expect(osdBottom(page)).not.toHaveClass(/videoOsdBottom-hidden/)

    await entryTitle(page, playing).focus()
    await page.keyboard.press('Escape')
    await expect(page.locator('#previewPopup')).toHaveCount(0)
    await expect(osdBottom(page)).toHaveClass(/videoOsdBottom-hidden/, { timeout: 8000 })
})
