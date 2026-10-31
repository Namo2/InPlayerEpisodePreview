import { type Page } from '@playwright/test'
import { type Jellyfin } from '../lib/jellyfin'
import { collectionMovie, testShowEpisode } from '../lib/media'
import { expectNoPreviewButton, expectPlaying, isSelected, listedIds, openDetails, openPreview, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

const localIntros = '07d86795-01f2-4d22-b174-cdc6056c3e7c'

test.use({ cinemaMode: true })

test.beforeEach(async ({ jf }) => {
    test.skip(!await jf.hasPlugin(localIntros), 'Local Intros is set up on 1011 and 12 only')
})

/** 10 s intro, then the item. The tests don't pause: they take a fraction of the 60 s clip. */
const expectPlayingAfterIntro = (page: Page, jf: Jellyfin, itemId: string): Promise<void> =>
    expect.poll(() => jf.nowPlaying(page), { message: 'item after the intro', timeout: 45_000 }).toBe(itemId)

test('no OSD button during a pre-roll intro, button once the episode plays', async ({ page, jf }) => {
    const episode = await jf.itemId(testShowEpisode(1, 4))
    const intros = await jf.api<{ Items: { Id: string }[] }>('GET', `/Items/${episode}/Intros?userId=${jf.provision.userId}`)
    expect(intros.Items, 'provision.sh sets up one intro').toHaveLength(1)
    const intro = intros.Items[0].Id

    await page.goto('/web/')
    // The plugin asks for the intro's type before it shows the button. Its answer decides.
    const introType = page.waitForResponse(r => r.url().includes(`/Items/${intro}/PreviewItemType`))
    await jf.play(page, episode, { pause: false })
    expect(await jf.nowPlaying(page), 'intro plays first').toBe(intro)
    expect(await (await introType).json()).toBe('Intro')
    await expectNoPreviewButton(page)

    await expectPlayingAfterIntro(page, jf, episode)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, episode)).toBeAttached()
})

// Queue is intro + movie. Without the intro, it is no queue of its own.
test('movie after an intro: its own group, no "Play Queue"', async ({ page, jf }) => {
    const movie = await jf.itemId(collectionMovie('C'))
    await page.goto('/web/')
    await jf.play(page, movie, { pause: false })
    await expectPlayingAfterIntro(page, jf, movie)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([movie])
})

test('queue in another order after an intro: "Play Queue" without the intro', async ({ page, jf }) => {
    const queue = await Promise.all([testShowEpisode(1, 5), testShowEpisode(2, 3), testShowEpisode(1, 2)].map(p => jf.itemId(p)))
    await page.goto('/web/')
    await jf.play(page, queue, { pause: false })
    await expectPlayingAfterIntro(page, jf, queue[0])

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Play Queue')
    expect(await listedIds(page)).toEqual(queue)
    await expect(isSelected(page, queue[0])).toBeAttached()
})

test('started from a playlist page with an intro: the playlist stays the group', async ({ page, jf }) => {
    const firstEntry = await jf.itemId(collectionMovie('C'))
    await openDetails(page, jf.provision.playlistId)
    await page.locator('.btnPlay:visible').click()
    await expectPlaying(page)
    await expectPlayingAfterIntro(page, jf, firstEntry)

    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Plugin Test Playlist')
    expect(await jf.names(await listedIds(page))).toEqual(['Collection Movie C', 'Episode 1x02', 'Episode 2x01', 'Clip 1'])
    await expect(isSelected(page, firstEntry)).toBeAttached()
})
