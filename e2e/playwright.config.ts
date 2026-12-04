import { defineConfig } from '@playwright/test'
import { authFile, servers } from './lib/jellyfin'

// Run via run.sh, or directly with --project=<server> (always). Only one server runs at a time (server/jf-use.sh).
// JF_HOST: the machine with the servers, this one by default.
const host = process.env.JF_HOST ?? 'localhost'

export default defineConfig({
    testDir: './tests',
    // One Chromium at a time. Keeps RAM low, and all tests share one Jellyfin session.
    workers: 1,
    fullyParallel: false,
    // Sized for 1 vCPU. Playback start and OSD rendering are slow there.
    timeout: 90_000,
    expect: { timeout: 15_000 },
    reporter: [['list'], ['html', { open: 'never' }]],
    use: {
        // Server-initiated play has no user gesture. Without this, Chromium blocks autoplay.
        launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
        viewport: { width: 1280, height: 720 },
        screenshot: 'only-on-failure',
        // A trace of every test: about 5.6 GB per run of 300 tests, test results and report together.
        trace: 'retain-on-failure',
    },
    projects: Object.entries(servers).flatMap(([name, { port }]) => [
        {
            name: `setup-${name}`,
            testMatch: /\.setup\.ts$/,
            use: { baseURL: `http://${host}:${port}` },
        },
        {
            name,
            dependencies: [`setup-${name}`],
            use: { baseURL: `http://${host}:${port}`, storageState: authFile(name) },
        },
    ]),
})
