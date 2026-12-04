import { collectionMovie, testShowEpisode } from '../lib/media'
import { expect, test } from '../lib/test'

// The plugin's REST endpoints, without a browser.

const unknownId = '0000000000000000000000000000dead'
const deviceId = 'e2e-api-test'

async function fetchStatus(url: string, init?: RequestInit): Promise<number> {
    const res = await fetch(url, init)
    await res.arrayBuffer()
    return res.status
}

test('ClientScript: no token needed, hashed URL immutable, other URLs revalidate by ETag', async ({ jf }) => {
    const plain = await fetch(`${jf.baseURL}/InPlayerPreview/ClientScript`)
    expect(plain.status).toBe(200)
    expect(plain.headers.get('content-type')).toContain('javascript')
    expect(plain.headers.get('cache-control')).toBe('no-cache')
    const etag = plain.headers.get('etag')!
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/)
    await plain.arrayBuffer()

    const hash = etag.slice(1, -1)
    const hashed = await fetch(`${jf.baseURL}/InPlayerPreview/ClientScript?v=${hash}`)
    expect(hashed.status).toBe(200)
    expect(hashed.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    await hashed.arrayBuffer()

    // An old hash after an update must not be cached for a year.
    const stale = await fetch(`${jf.baseURL}/InPlayerPreview/ClientScript?v=0000000000000000`)
    expect(stale.headers.get('cache-control')).toBe('no-cache')
    await stale.arrayBuffer()

    expect(await fetchStatus(`${jf.baseURL}/InPlayerPreview/ClientScript`, { headers: { 'If-None-Match': etag } })).toBe(304)
})

test('web client: exactly one script tag, its hash matches the script', async ({ jf }) => {
    const html = await (await fetch(`${jf.baseURL}/web/`)).text()
    const tags = html.match(/<script plugin="InPlayerEpisodePreview"[^>]*>/g) ?? []
    expect(tags).toHaveLength(1)
    const src = tags[0]!.match(/src="([^"]+)"/)![1]
    expect(src).toMatch(/^\/InPlayerPreview\/ClientScript\?v=[0-9a-f]{16}$/)

    const script = await fetch(jf.baseURL + src)
    expect(script.status).toBe(200)
    expect(script.headers.get('etag')).toBe(`"${new URL(src, jf.baseURL).searchParams.get('v')}"`)
    await script.arrayBuffer()
})

test('endpoints answer 401 without a token', async ({ jf }) => {
    const { userId, collectionId } = jf.provision
    const item = await jf.itemId(testShowEpisode(1, 1))
    const paths = [
        '/InPlayerPreview/ServerSettings',
        '/InPlayerPreview/PluginSettings',
        '/InPlayerPreview/NowPlayingItem',
        `/InPlayerPreview/Items/${item}`,
        `/InPlayerPreview/Items/${item}/Play/0`,
        `/InPlayerPreview/Users/${userId}/${deviceId}/Items/${item}/PreviewItemType`,
        `/InPlayerPreview/Users/${userId}/${deviceId}/Items/${item}/PreviewData`,
        `/InPlayerPreview/Users/${userId}/Groups/${collectionId}/Items`,
        `/InPlayerPreview/Users/${userId}/Groups/${collectionId}/WatchedCount`,
        `/InPlayerPreview/Users/${userId}/Items/${item}/ContainingCollections`,
        `/InPlayerPreview/Users/${userId}/Items/${item}/Versions`,
        `/InPlayerPreview/Users/${userId}/${deviceId}/SourceCollection/${collectionId}`,
        `/InPlayerPreview/Users/${userId}/${deviceId}/SourceCollection`,
    ]
    const statuses = await Promise.all(paths.map(async path => [path, await fetchStatus(jf.baseURL + path)]))
    expect(Object.fromEntries(statuses)).toEqual(Object.fromEntries(paths.map(path => [path, 401])))
})

test('unknown user, item or group: 404 on each endpoint', async ({ jf }) => {
    const { userId, collectionId } = jf.provision
    const item = await jf.itemId(testShowEpisode(1, 1))
    const paths = [
        `/Items/${unknownId}`,
        `/Users/${unknownId}/${deviceId}/Items/${item}/PreviewItemType`,
        `/Users/${userId}/${deviceId}/Items/${unknownId}/PreviewItemType`,
        `/Users/${unknownId}/${deviceId}/Items/${item}/PreviewData`,
        `/Users/${userId}/${deviceId}/Items/${unknownId}/PreviewData`,
        `/Users/${unknownId}/Groups/${collectionId}/Items`,
        `/Users/${userId}/Groups/${unknownId}/Items`,
        `/Users/${unknownId}/Groups/${collectionId}/WatchedCount`,
        `/Users/${userId}/Groups/${unknownId}/WatchedCount`,
        `/Users/${unknownId}/Items/${item}/ContainingCollections`,
        `/Users/${userId}/Items/${unknownId}/ContainingCollections`,
        `/Users/${unknownId}/Items/${item}/Versions`,
        `/Users/${userId}/Items/${unknownId}/Versions`,
    ]
    const auth = { headers: { Authorization: `MediaBrowser Token="${jf.provision.apiKey}"` } }
    const statuses = await Promise.all(paths.map(async path => [path, await fetchStatus(`${jf.baseURL}/InPlayerPreview${path}`, auth)]))
    expect(Object.fromEntries(statuses)).toEqual(Object.fromEntries(paths.map(path => [path, 404])))
})

test('Versions of an item without media sources: empty list, not an error', async ({ jf }) => {
    const result = await jf.api<{ Versions: unknown[], ActiveVersionId?: string }>('GET',
        `/InPlayerPreview/Users/${jf.provision.userId}/Items/${jf.provision.collectionId}/Versions`)
    expect(result.Versions).toEqual([])
    // Jellyfin's JSON leaves out null fields.
    expect(result.ActiveVersionId).toBeUndefined()
})

test('group of a single movie: one entry, a later page is empty', async ({ jf }) => {
    const movie = await jf.itemId(collectionMovie('A'))
    const path = `/InPlayerPreview/Users/${jf.provision.userId}/Groups/${movie}/Items`
    const first = await jf.api<{ Items: { Id: string }[], TotalRecordCount: number }>('GET', `${path}?startIndex=0`)
    expect(first.Items.map(i => i.Id)).toEqual([movie])
    expect(first.TotalRecordCount).toBe(1)

    const second = await jf.api<{ Items: unknown[], TotalRecordCount: number }>('GET', `${path}?startIndex=1`)
    expect(second.Items).toEqual([])
    expect(second.TotalRecordCount).toBe(1)
})

// An API key has no session to play in.
test('Play with an API key: 404', async ({ jf }) => {
    const item = await jf.itemId(testShowEpisode(1, 1))
    const auth = { headers: { Authorization: `MediaBrowser Token="${jf.provision.apiKey}"` } }
    expect(await fetchStatus(`${jf.baseURL}/InPlayerPreview/Items/${item}/Play/0`, auth)).toBe(404)
})

test('SourceCollection: set, read, clear with the empty GUID', async ({ jf }) => {
    const path = `/InPlayerPreview/Users/${jf.provision.userId}/${deviceId}/SourceCollection`
    const auth = { headers: { Authorization: `MediaBrowser Token="${jf.provision.apiKey}"` } }
    try {
        await jf.api('GET', `${path}/${jf.provision.collectionId}`)
        const recorded = await jf.api<string>('GET', path)
        expect(recorded.replace(/-/g, '')).toBe(jf.provision.collectionId)
    } finally {
        await jf.api('GET', `${path}/00000000-0000-0000-0000-000000000000`)
    }
    expect(await fetchStatus(jf.baseURL + path, auth)).toBe(404)
})
