import { test as base } from '@playwright/test'
import { Jellyfin, pluginId, type Provision, readProvision } from './jellyfin'

export interface PluginConfig {
    /** Merges into the server's plugin configuration. The fixture restores the original after the test. */
    set(patch: Record<string, unknown>): Promise<void>
}

export const test = base.extend<{ server: string, jf: Jellyfin, cinemaMode: boolean, pluginConfig: PluginConfig }, { provision: Provision }>({
    cinemaMode: [false, { option: true }],
    // Project name = server name, setup projects carry a "setup-" prefix.
    server: async ({}, use, testInfo) => use(testInfo.project.name.replace(/^setup-/, '')),
    provision: [async ({}, use, workerInfo) => use(await readProvision(workerInfo.project.use.baseURL!)), { scope: 'worker' }],
    jf: async ({ baseURL, provision }, use) => use(new Jellyfin(baseURL!, provision)),
    // jellyfin-web keeps cinema mode only in localStorage, default on. Off unless a test opts in (test.use({ cinemaMode: true })),
    // else every play from the start gets a pre-roll intro first where Local Intros is set up (1011).
    page: async ({ page, jf, cinemaMode }, use) => {
        await page.addInitScript(([key, value]) => localStorage.setItem(key, value),
            [`${jf.provision.userId}-enableCinemaMode`, String(cinemaMode)])
        await use(page)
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
