import { testShowEpisode } from '../lib/media'
import { expectNoPreviewButton, isSelected, openPreview, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

const localIntros = '07d86795-01f2-4d22-b174-cdc6056c3e7c'

test.use({ cinemaMode: true })

test('no OSD button during a pre-roll intro, button once the episode plays', async ({ page, jf }) => {
    test.skip(!await jf.hasPlugin(localIntros), 'Local Intros is set up on 1011 only')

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

    // 10 s intro, then the episode.
    await expect.poll(() => jf.nowPlaying(page), { message: 'episode after the intro', timeout: 45_000 }).toBe(episode)
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Season 1')
    await expect(isSelected(page, episode)).toBeAttached()
})
