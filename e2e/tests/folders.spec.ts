import { homeVideo, sharedMovie, versionMovie } from '../lib/media'
import { groupEntries, isSelected, listedIds, openPreview, playButton, popupTitle } from '../lib/player'
import { expect, test } from '../lib/test'

test.beforeEach(async ({ page, pluginConfig }, testInfo) => {
    if (testInfo.title.startsWith('DisplayMovieFolderSiblings on')) await pluginConfig.set({ DisplayMovieFolderSiblings: true })
    await page.goto('/web/')
})

test('DisplayMovieFolderSiblings off (default): a movie in a shared folder lists alone', async ({ page, jf }) => {
    const movie = await jf.itemId(sharedMovie('Two'))
    await jf.play(page, movie)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([movie])
})

test('DisplayMovieFolderSiblings on: the folder is the group, movies in name order, one starts from the list', async ({ page, jf }) => {
    const movie = await jf.itemId(sharedMovie('Two'))
    const sibling = await jf.itemId(sharedMovie('Three'))
    await jf.play(page, movie)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Shared Folder')
    expect(await jf.names(await listedIds(page))).toEqual(['Shared Movie One', 'Shared Movie Three', 'Shared Movie Two'])
    await expect(isSelected(page, movie)).toBeAttached()

    await playButton(page, sibling).click()
    await expect.poll(() => jf.nowPlaying(page), { message: 'now playing item' }).toBe(sibling)
})

// A movie folder with only versions of one movie is no folder item. The movie's parent is the library then.
test('DisplayMovieFolderSiblings on: a movie in its own folder lists alone, not the whole library', async ({ page, jf }) => {
    const movie = await jf.itemId(versionMovie)
    await jf.play(page, movie)
    await openPreview(page)

    await expect(popupTitle(page)).toHaveText('Search Collections/Playlists')
    expect(await listedIds(page)).toEqual([movie])
})

test('bare video at the library root: lists the videos next to it, playing one selected', async ({ page, jf }) => {
    const clip = await jf.itemId(homeVideo)
    await jf.play(page, clip)
    await openPreview(page)

    expect(await jf.names(await listedIds(page))).toEqual(['Clip 1', 'Clip 2'])
    await expect(isSelected(page, clip)).toBeAttached()
})

test('bare video at the library root: title names the library, title click lists the groups', async ({ page, jf }) => {
    test.fail(true, 'Known bug: ActiveGroupId is the physical library folder (item.GetParent()), the groups are the user views '
        + '(GetFolderGroups, parent\'s children). So activeGroup is undefined: empty title, and a title click throws on activeGroup.indexNumber and blanks the list.')

    await jf.play(page, await jf.itemId(homeVideo))
    await openPreview(page)
    await expect(popupTitle(page)).toHaveText('Home Videos')

    await page.locator('#previewPopup .previewPopupTitle').click()
    await expect(groupEntries(page).filter({ hasText: 'Home Videos' })).toBeVisible()
})
