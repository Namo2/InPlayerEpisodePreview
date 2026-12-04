import { expect, test as base } from '@playwright/test'
import { Jellyfin, pluginId, type Provision, readProvision, type TestUser, UserClient } from './jellyfin'
import { ListView } from './player'
import { trackRequests } from './requests'

// Logger.ts writes this prefix. The script path is in the stack of an error the plugin throws.
const pluginLogPrefix = '[InPlayerEpisodePreview]'
const pluginScriptPath = '/InPlayerPreview/ClientScript'

export interface PluginConfig {
    /** Merges into the server's plugin configuration. The fixture restores the original after the test. */
    set(patch: Record<string, unknown>): Promise<void>
}

/** Tag of a test for the Minimal list view: ▶ in the title row, entries open on click. Default view is Normal. */
export const minimalView = '@minimal'

/** Tag of a test for jellyfin-web's TV layout: arrow keys move the focus, Escape is the remote's back button. */
export const tvLayout = '@tv'

export interface ServerConfig {
    /** Merges into the server configuration. The fixture restores the original after the test. */
    set(patch: Record<string, unknown>): Promise<void>
}

export interface ItemMetadata {
    /** Merges into the item's metadata, like jellyfin-web's metadata editor. The fixture restores the original after the test. */
    set(itemId: string, patch: Record<string, unknown>): Promise<void>
}

export interface PlayQueue {
    /** Turns the "Play Queue" group on in the frontend. The server sends DisablePlayQueue: true, no plugin option. Call before page.goto. */
    enable(): Promise<void>
}

export const test = base.extend<{
    server: string
    jf: Jellyfin
    cinemaMode: boolean
    /**
     * Plugin errors a test causes on purpose. Everything else in the browser fails the test.
     * test.use reads an array of two as [value, options]. Join two patterns into one RegExp.
     */
    allowedPluginErrors: RegExp[]
    pluginConfig: PluginConfig
    serverConfig: ServerConfig
    itemMetadata: ItemMetadata
    playQueue: PlayQueue
    asUser: (user: TestUser) => Promise<UserClient>
}, { provision: Provision }>({
    cinemaMode: [false, { option: true }],
    allowedPluginErrors: [[], { option: true }],
    // Project name = server name, setup projects carry a "setup-" prefix.
    server: async ({}, use, testInfo) => use(testInfo.project.name.replace(/^setup-/, '')),
    provision: [async ({}, use, workerInfo) => use(await readProvision(workerInfo.project.use.baseURL!)), { scope: 'worker' }],
    jf: async ({ baseURL, provision }, use) => use(new Jellyfin(baseURL!, provision)),
    // The plugin catches most of its errors, logs them and goes on. A test that checks something else would pass, so this check runs on all of them.
    // pluginConfig first: it sets the view of a @minimal test before a beforeEach loads the page.
    page: async ({ page, jf, cinemaMode, allowedPluginErrors, pluginConfig: _ }, use, testInfo) => {
        trackRequests(page)
        const errors: string[] = []
        page.on('console', message => {
            if (message.type() === 'error' && message.text().startsWith(pluginLogPrefix)) errors.push(message.text())
        })
        page.on('pageerror', error => {
            // Other page errors are jellyfin-web's own. A rejected request has no stack at all: ApiClient rejects with a Response.
            // So plugin calls to ApiClient need their own catch, that logs it.
            if (error.stack?.includes(pluginScriptPath)) errors.push(error.stack)
        })

        // jellyfin-web keeps cinema mode only in localStorage, per user, default on. Off unless a test opts in (test.use({ cinemaMode: true })),
        // else every play from the start gets a pre-roll intro first (Local Intros).
        await page.addInitScript(({ userIds, value }) => userIds.forEach(id => localStorage.setItem(`${id}-enableCinemaMode`, value)),
            { userIds: Object.values(jf.provision.userIds), value: String(cinemaMode) })
        // jellyfin-web reads the layout once at startup (layoutManager.init), same key on 10.10, 10.11 and Jellyfin v12.
        if (testInfo.tags.includes(tvLayout)) await page.addInitScript(() => localStorage.setItem('layout', 'tv'))
        await use(page)

        expect(errors.filter(error => !allowedPluginErrors.some(allowed => allowed.test(error))), 'plugin errors in the browser').toEqual([])
    },
    // Logged out after the test, no extra session stays behind.
    asUser: async ({ baseURL }, use) => {
        const clients: UserClient[] = []
        await use(async user => {
            const client = await UserClient.logIn(baseURL!, user)
            clients.push(client)
            return client
        })
        await Promise.all(clients.map(client => client.logOut()))
    },
    // The frontend reads the settings once at startup: set them before page.goto.
    pluginConfig: async ({ jf }, use, testInfo) => {
        const path = `/Plugins/${pluginId}/Configuration`
        const original = await jf.api<Record<string, unknown>>('GET', path)
        let current = original
        const set = async (patch: Record<string, unknown>): Promise<void> => {
            current = { ...current, ...patch }
            await jf.api('POST', path, current)
        }
        if (testInfo.tags.includes(minimalView)) await set({ ListView: ListView.Minimal })
        await use({ set })
        if (current !== original) await jf.api('POST', path, original)
    },
    serverConfig: async ({ jf }, use) => {
        const path = '/System/Configuration'
        const original = await jf.api<Record<string, unknown>>('GET', path)
        let changed = false
        await use({
            set: async patch => {
                changed = true
                await jf.api('POST', path, { ...original, ...patch })
            },
        })
        if (changed) await jf.api('POST', path, original)
    },
    itemMetadata: async ({ jf }, use) => {
        const originals = new Map<string, Record<string, unknown>>()
        await use({
            set: async (itemId, patch) => {
                const current = await jf.api<Record<string, unknown>>('GET', `/Items/${itemId}?userId=${jf.provision.userId}`)
                if (!originals.has(itemId)) originals.set(itemId, current)
                await jf.api('POST', `/Items/${itemId}`, { ...current, ...patch })
            },
        })
        for (const [itemId, original] of originals) await jf.api('POST', `/Items/${itemId}`, original)
    },
    playQueue: async ({ page }, use) => use({
        enable: async () => {
            await page.route(/\/InPlayerPreview\/PluginSettings/, async route => {
                const response = await route.fetch()
                await route.fulfill({ response, json: { ...await response.json(), DisablePlayQueue: false } })
            })
        },
    }),
})

export { expect }
