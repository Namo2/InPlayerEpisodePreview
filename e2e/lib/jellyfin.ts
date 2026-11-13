import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { requestsAnswered } from './requests'

// Keys match the jf-use.sh argument.
export const servers: Record<string, { port: number, version: string }> = {
    '1010': { port: 8710, version: '10.10.' },
    '1011': { port: 8711, version: '10.11.' },
    '12': { port: 8712, version: '12.' },
}

/** provision.sh creates them, password = name. dev: admin. viewer: all libraries. restricted: only Movies. */
export const testUsers = ['dev', 'viewer', 'restricted'] as const
export type TestUser = typeof testUsers[number]

export const authFile = (server: string, user: TestUser = 'dev'): string => join(__dirname, '..', '.auth', `${server}-${user}.json`)

export interface Provision {
    user: string
    password: string
    userId: string
    userIds: Record<TestUser, string>
    apiKey: string
    collectionId: string
    playlistId: string
    /** Owner: dev. Holds Collection Movie A. */
    privatePlaylistId: string
}

type Method = 'GET' | 'POST' | 'DELETE'

async function request<T>(baseURL: string, authorization: string, method: Method, path: string, body?: unknown): Promise<T> {
    const res = await fetch(baseURL + path, {
        method,
        headers: {
            Authorization: authorization,
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
    const text = await res.text()
    return (text ? JSON.parse(text) : undefined) as T
}

const deviceAuth = (deviceId: string): string => `MediaBrowser Client="e2e", Device="e2e", DeviceId="${deviceId}", Version="1.0.0"`

/**
 * Names and credentials are fixed by provision.sh. The API key and ids come from the server,
 * so the tests only need its URL, not its disk.
 */
export async function readProvision(baseURL: string): Promise<Provision> {
    const user = 'dev'
    const password = 'dev'
    const device = deviceAuth('e2e-tests')
    const login = await request<{ AccessToken: string, User: { Id: string } }>(baseURL, device, 'POST', '/Users/AuthenticateByName', { Username: user, Pw: password })
        .catch((e: Error) => {
            throw new Error(`Login as ${user} on ${baseURL} failed: ${e.message}. Start and provision the server first, see e2e/README.md.`)
        })
    const auth = `${device}, Token="${login.AccessToken}"`
    const notProvisioned = (what: string): Error => new Error(`No ${what} on ${baseURL}. Run e2e/server/provision.sh on that server.`)

    const keys = await request<{ Items: { AppName: string, AccessToken: string }[] }>(baseURL, auth, 'GET', '/Auth/Keys')
    const apiKey = keys.Items.find(k => k.AppName === 'e2e')?.AccessToken
    if (!apiKey) throw notProvisioned('API key "e2e"')

    const idOf = async (type: string, name: string): Promise<string> => {
        const { Items } = await request<{ Items: { Id: string, Name: string }[] }>(baseURL, auth, 'GET',
            `/Items?userId=${login.User.Id}&recursive=true&includeItemTypes=${type}`)
        const item = Items.find(i => i.Name === name)
        if (!item) throw notProvisioned(`${type} "${name}"`)
        return item.Id
    }
    const collectionId = await idOf('BoxSet', 'Plugin Test Collection')
    const playlistId = await idOf('Playlist', 'Plugin Test Playlist')
    const privatePlaylistId = await idOf('Playlist', 'Private Test Playlist')

    const users = await request<{ Id: string, Name: string }[]>(baseURL, auth, 'GET', '/Users')
    const idOfUser = (name: TestUser): string => {
        const found = users.find(u => u.Name === name)
        if (!found) throw notProvisioned(`user "${name}"`)
        return found.Id
    }
    const userIds = { dev: idOfUser('dev'), viewer: idOfUser('viewer'), restricted: idOfUser('restricted') }

    // Tests use the API key. No extra session stays behind on the server.
    await request(baseURL, auth, 'POST', '/Sessions/Logout')
    return { user, password, userId: login.User.Id, userIds, apiKey, collectionId, playlistId, privatePlaylistId }
}

/** API client with a user's own token, for what that user may do. The API key may do everything. */
export class UserClient {
    private constructor(private readonly baseURL: string, private readonly auth: string, readonly userId: string) {}

    static async logIn(baseURL: string, user: TestUser): Promise<UserClient> {
        const device = deviceAuth(`e2e-${user}`)
        const login = await request<{ AccessToken: string, User: { Id: string } }>(baseURL, device, 'POST', '/Users/AuthenticateByName', { Username: user, Pw: user })
        return new UserClient(baseURL, `${device}, Token="${login.AccessToken}"`, login.User.Id)
    }

    async api<T = any>(method: Method, path: string, body?: unknown): Promise<T> {
        return request<T>(this.baseURL, this.auth, method, path, body)
    }

    /** Status of a GET. For checks on refused requests, api() throws on these. */
    async status(path: string): Promise<number> {
        const res = await fetch(this.baseURL + path, { headers: { Authorization: this.auth } })
        await res.text()
        return res.status
    }

    async logOut(): Promise<void> {
        await this.api('POST', '/Sessions/Logout')
    }
}

interface Item {
    Id: string
    Name: string
    Path: string
}

export const pluginId = '73833d5f-0bcb-45dc-ab8b-7ce668f4345d'
export const ticksPerSecond = 10_000_000

interface Session {
    Id: string
    SupportsRemoteControl: boolean
    NowPlayingItem?: { Id: string }
    PlayState?: { PositionTicks?: number, MediaSourceId?: string, IsPaused?: boolean, PlaybackOrder?: 'Default' | 'Shuffle' }
    /** 10.x updates it with every progress report, Jellyfin v12 only on playback stop. */
    NowPlayingQueue?: { Id: string, PlaylistItemId: string }[]
}

export interface UserData {
    Played: boolean
    IsFavorite: boolean
    PlaybackPositionTicks: number
}

/** State of the player's <video> element. */
export const videoState = (page: Page): Promise<{ src?: string, time: number, paused: boolean }> => page.evaluate(() => {
    const video = document.querySelector<HTMLVideoElement>('video.htmlvideoplayer')
    return { src: video?.currentSrc, time: video?.currentTime ?? 0, paused: video?.paused ?? true }
})

export class Jellyfin {
    /** Promise, not the list: parallel lookups (Promise.all over itemId) share one request. */
    private items?: Promise<Item[]>

    constructor(readonly baseURL: string, readonly provision: Provision) {}

    async api<T = any>(method: Method, path: string, body?: unknown): Promise<T> {
        return request<T>(this.baseURL, `MediaBrowser Token="${this.provision.apiKey}"`, method, path, body)
    }

    async hasPlugin(id: string): Promise<boolean> {
        // /Plugins returns ids without dashes.
        const plugins = await this.api<{ Id: string, Status: string }[]>('GET', '/Plugins')
        return plugins.some(p => p.Id === id.replace(/-/g, '') && p.Status === 'Active')
    }

    private async allItems(): Promise<Item[]> {
        this.items ??= this.api<{ Items: Item[] }>('GET',
            `/Items?userId=${this.provision.userId}&recursive=true&includeItemTypes=Movie,Episode,Video&fields=Path&limit=1000`).then(r => r.Items)
        return this.items
    }

    /** Id of the video at that path below /media (gen-media.sh layout). */
    async itemId(path: string): Promise<string> {
        const item = (await this.allItems()).find(i => i.Path === `/media/${path}`)
        if (!item) throw new Error(`no item at /media/${path}`)
        return item.Id
    }

    /** Id of a stacked video's second part. Parts aren't library items, so itemId() can't find them. */
    async additionalPart(itemId: string): Promise<string> {
        const { Items } = await this.api<{ Items: { Id: string }[] }>('GET', `/Videos/${itemId}/AdditionalParts?userId=${this.provision.userId}`)
        return Items[0].Id
    }

    /** Names for ids, for readable assertions. Unique within one list, not across shows. */
    async names(ids: string[]): Promise<string[]> {
        const items = await this.allItems()
        return ids.map(id => items.find(i => i.Id === id)?.Name ?? id)
    }

    /** The browser's own session. Exists once the web client connected its websocket. */
    async session(page: Page, timeout: number = 15_000): Promise<Session> {
        await page.waitForFunction(() => (window as any).ApiClient?.getCurrentUserId())
        const deviceId: string = await page.evaluate(() => (window as any).ApiClient.deviceId())
        let session: Session | undefined
        let seen = ''
        const found = expect.poll(async () => {
            // A new session has no capabilities for a moment. GET /Sessions then throws a NullReferenceException
            // (DeviceManager.ToClientCapabilitiesDto, 10.10–12) and answers 500. Retry.
            const sessions = await this.api<Session[]>('GET', `/Sessions?deviceId=${encodeURIComponent(deviceId)}`)
                .catch((e: Error) => { seen = e.message; return [] })
            if (sessions.length) seen = JSON.stringify(sessions.map(s => ({
                Id: s.Id, SupportsRemoteControl: s.SupportsRemoteControl, Capabilities: (s as any).Capabilities, LastActivityDate: (s as any).LastActivityDate,
            })))
            session = sessions.find(s => s.SupportsRemoteControl)
            return session != null
        }, { timeout }).toBe(true)
        await found.catch(() => {
            throw new Error(`No remote-controllable session for device ${deviceId}. Last seen: ${seen || 'no session'}`)
        })
        return session!
    }

    /**
     * session() for a page that may have just loaded. play() calls it. Call it before playback started with jellyfin-web's own buttons,
     * if the test sends remote commands later: once the video plays, a reload would end it.
     * 10.10 creates sessions non-atomically (SessionManager.GetSessionInfo). The web client's first requests race with its
     * websocket connect, and the socket can stay on a session that got overwritten. That page never gets remote-controllable.
     * A reload connects a new socket.
     * The overwrite can come seconds after the first check: a request that missed the session stores its own when it ends.
     * Requests sent after the session existed find it. So the check waits for the answers to the requests sent so far, then checks again.
     */
    async ensureRemoteControl(page: Page): Promise<Session> {
        for (let reloads = 0; reloads < 3; reloads++) {
            try {
                await this.session(page, 8_000)
            } catch (e) {
                console.warn(`Reloading the page, no remote-controllable session: ${(e as Error).message.slice(0, 80)}`)
                await page.reload({ waitUntil: 'networkidle' })
                continue
            }
            await requestsAnswered(page)
            const session = await this.session(page, 2_000).catch(() => undefined)
            if (session) return session
            console.warn('Reloading the page, its remote-controllable session got replaced')
            await page.reload({ waitUntil: 'networkidle' })
        }
        return this.session(page)
    }

    /**
     * Sends a play command, waits for the video page.
     * Seen on 10.10: session looks remote-controllable, server answers 204, page gets no command.
     * Reload and new command fix it. Remote control is Jellyfin's code, so this hides no plugin bug.
     */
    private async sendPlay(page: Page, query: string): Promise<void> {
        for (let reloads = 0; ; reloads++) {
            const { Id } = await this.ensureRemoteControl(page)
            await this.api('POST', `/Sessions/${Id}/Playing?${query}`)
            try {
                return await page.waitForURL(/\/video/, { timeout: reloads < 2 ? 15_000 : undefined })
            } catch (e) {
                if (reloads >= 2) throw e
                console.warn('Reloading the page, no reaction to the play command')
                await page.reload({ waitUntil: 'networkidle' })
            }
        }
    }

    /**
     * Starts playback in the browser through the remote control API, like casting from another client.
     * Several ids play as a queue in that order. A single episode id gets expanded by the server to the rest of its series.
     * Pauses once it plays: tests run slow on 1 vCPU, a 60 s clip would end and the next episode would start mid-test.
     * startIndex: queue entry to start at.
     */
    async play(page: Page, itemIds: string | string[],
        { pause = true, mediaSourceId, startIndex }: { pause?: boolean, mediaSourceId?: string, startIndex?: number } = {}): Promise<void> {
        const { src } = await videoState(page)
        const version = mediaSourceId ? `&mediaSourceId=${mediaSourceId}` : ''
        const start = startIndex === undefined ? '' : `&startIndex=${startIndex}`
        await this.sendPlay(page, `playCommand=PlayNow&itemIds=${[itemIds].flat().join(',')}${version}${start}`)
        // Second play on one page: old video keeps its time and paused state until the new one loads. A Pause before that gets lost.
        await expect.poll(async () => (await videoState(page)).src, { message: 'new video loaded' }).not.toBe(src)
        await this.whilePlaying(page, pause)
    }

    /** Skips to the next queue entry. Pauses like play(). */
    async next(page: Page, { pause = true }: { pause?: boolean } = {}): Promise<void> {
        const before = await this.nowPlaying(page)
        await this.command(page, 'NextTrack')
        // Between two entries the session has no item for a moment.
        await expect.poll(async () => {
            const playing = await this.nowPlaying(page)
            return playing !== undefined && playing !== before
        }, { message: 'next queue entry' }).toBe(true)
        await this.whilePlaying(page, pause)
    }

    /** Playstate command on the browser's session: Pause, Unpause, NextTrack, Seek, ... */
    async command(page: Page, command: string, query: string = ''): Promise<void> {
        const { Id } = await this.session(page)
        await this.api('POST', `/Sessions/${Id}/Playing/${command}${query}`)
    }

    /**
     * Seeks on the browser's session and waits until the video finished the seek. A paused video stays paused.
     * currentTime has the target from the seek's start. jellyfin-web reports the time of the last timeupdate, and a seek fires one
     * only once finished. A stop before that reports the time before the seek.
     */
    async seek(page: Page, seconds: number): Promise<void> {
        const seekedCount = (): Promise<number> => page.evaluate(() => {
            const video = document.querySelector('video.htmlvideoplayer') as (HTMLVideoElement & { seekedCount?: number }) | null
            if (!video) return 0
            if (video.seekedCount === undefined) {
                video.seekedCount = 0
                video.addEventListener('seeked', () => { video.seekedCount!++ })
            }
            return video.seekedCount
        })
        const before = await seekedCount()
        await this.command(page, 'Seek', `?seekPositionTicks=${seconds * ticksPerSecond}`)
        await expect.poll(async () => await seekedCount() > before && Math.abs((await videoState(page)).time - seconds) < 1,
            { message: `seeked to ${seconds} s` }).toBe(true)
    }

    private async whilePlaying(page: Page, pause: boolean): Promise<void> {
        await expect.poll(async () => (await videoState(page)).time, { message: 'video playing' }).toBeGreaterThan(0)
        if (!pause) return
        await this.command(page, 'Pause')
        await expect.poll(async () => (await videoState(page)).paused, { message: 'video paused' }).toBe(true)
    }

    /** Forgets the collection or playlist the plugin recorded as source for this page's device. */
    async clearSourceCollection(page: Page, userId: string): Promise<void> {
        await page.waitForFunction(() => (window as any).ApiClient?.getCurrentUserId())
        const deviceId: string = await page.evaluate(() => (window as any).ApiClient.deviceId())
        await this.api('GET', `/InPlayerPreview/Users/${userId}/${encodeURIComponent(deviceId)}/SourceCollection/00000000-0000-0000-0000-000000000000`)
    }

    async nowPlaying(page: Page): Promise<string | undefined> {
        return (await this.session(page)).NowPlayingItem?.Id
    }

    async userData(itemId: string): Promise<UserData> {
        return this.api('GET', `/UserItems/${itemId}/UserData?userId=${this.provision.userId}`)
    }

    async setPlayed(itemId: string, played: boolean): Promise<void> {
        await this.api(played ? 'POST' : 'DELETE', `/UserPlayedItems/${itemId}?userId=${this.provision.userId}`)
    }

    /** Saved resume position. The list shows it once the group gets loaded, so set it before the playback starts. */
    async setPosition(itemId: string, seconds: number): Promise<void> {
        await this.api('POST', `/UserItems/${itemId}/UserData?userId=${this.provision.userId}`, { PlaybackPositionTicks: seconds * ticksPerSecond })
    }
}
