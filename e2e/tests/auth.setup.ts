import { authFile, pluginId, servers } from '../lib/jellyfin'
import { expect, test as setup } from '../lib/test'

// A stopped or unprovisioned server already fails in the jf fixture (readProvision).
setup('right server with the plugin, log in', async ({ page, baseURL, server, jf }) => {
    const { Version: version } = await jf.api<{ Version: string }>('GET', '/System/Info/Public')
    if (!version.startsWith(servers[server].version))
        throw new Error(`${baseURL} runs Jellyfin ${version}, expected ${servers[server].version}x.`)
    if (!await jf.hasPlugin(pluginId))
        throw new Error(`Plugin not active on ${baseURL}. Run e2e/deploy.sh ${server}.`)

    await page.goto('/web/')
    const name = page.locator('#txtManualName')
    const manualButton = page.locator('.btnManual')
    // Hidden users get the manual form directly, visible users a user list with a "Manual Login" button.
    await expect(name.or(manualButton).first()).toBeVisible()
    if (!await name.isVisible()) await manualButton.click()
    await name.fill(jf.provision.user)
    await page.locator('#txtManualPassword').fill(jf.provision.password)
    await page.locator('.manualLoginForm [type="submit"]').click()
    await page.waitForURL(/\/home/)

    await page.context().storageState({ path: authFile(server) })
})
