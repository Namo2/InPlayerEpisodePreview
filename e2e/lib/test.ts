import { test as base } from '@playwright/test'
import { Jellyfin, pluginId, type Provision, readProvision, type TestUser, UserClient } from './jellyfin'

export interface PluginConfig {
    /** Merges into the server's plugin configuration. The fixture restores the original after the test. */
    set(patch: Record<string, unknown>): Promise<void>
}

export const test = base.extend<{ server: string, jf: Jellyfin, cinemaMode: boolean, pluginConfig: PluginConfig, asUser: (user: TestUser) => Promise<UserClient> }, { provision: Provision }>({
    cinemaMode: [false, { option: true }],
    // Project name = server name, setup projects carry a "setup-" prefix.
    server: async ({}, use, testInfo) => use(testInfo.project.name.replace(/^setup-/, '')),
    provision: [async ({}, use, workerInfo) => use(await readProvision(workerInfo.project.use.baseURL!)), { scope: 'worker' }],
    jf: async ({ baseURL, provision }, use) => use(new Jellyfin(baseURL!, provision)),
    // jellyfin-web keeps cinema mode only in localStorage, per user, default on. Off unless a test opts in (test.use({ cinemaMode: true })),
    // else every play from the start gets a pre-roll intro first (Local Intros).
    page: async ({ page, jf, cinemaMode }, use) => {
        await page.addInitScript(({ userIds, value }) => userIds.forEach(id => localStorage.setItem(`${id}-enableCinemaMode`, value)),
            { userIds: Object.values(jf.provision.userIds), value: String(cinemaMode) })
        await use(page)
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
    pluginConfig: async ({ jf }, use) => {
        const path = `/Plugins/${pluginId}/Configuration`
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
})

export { expect } from '@playwright/test'
