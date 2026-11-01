import { authFile, pluginId, servers, testUsers } from '../lib/jellyfin'
import { logInThroughUi } from '../lib/player'
import { test as setup } from '../lib/test'

// A stopped or unprovisioned server already fails in the jf fixture (readProvision).
setup('right server with the plugin, log in', async ({ browser, baseURL, server, jf }) => {
    const { Version: version } = await jf.api<{ Version: string }>('GET', '/System/Info/Public')
    if (!version.startsWith(servers[server].version))
        throw new Error(`${baseURL} runs Jellyfin ${version}, expected ${servers[server].version}x.`)
    if (!await jf.hasPlugin(pluginId))
        throw new Error(`Plugin not active on ${baseURL}. Run e2e/deploy.sh ${server}.`)

    for (const user of testUsers) {
        const context = await browser.newContext({ baseURL })
        const page = await context.newPage()
        await page.goto('/web/')
        // Password = name.
        await logInThroughUi(page, user, user)
        await context.storageState({ path: authFile(server, user) })
        await context.close()
    }
})
