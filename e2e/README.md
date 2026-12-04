# E2E tests

Playwright tests that run the plugin on real Jellyfin servers: 10.10.7, 10.11.11 and 12.4, each in Docker. Only one server runs at a time.

Server argument in all commands: `1010`, `1011` or `12`. `12` is the day-to-day server. Start with that one.

## Requirements

| Tool | For |
|---|---|
| Docker with the compose plugin, usable without `sudo` | The servers. ~2.5 GB disk per image |
| bash, curl, jq, python3 | The server scripts |
| ffmpeg with libvpx and libopus | Test media |
| Node.js 22 | Playwright and the plugin's webpack build |
| .NET SDK 10 | Plugin build. Also builds the `net8.0` and `net9.0` targets for `1010` and `1011` |

Ports 8710, 8711 and 8712 must be free. The first setup downloads from Docker Hub, GitHub and repo.jellyfin.org.

Tested on Linux. The scripts only need bash and Docker, but macOS and WSL2 are untested.

## First setup

From the repo root:

```bash
# Plugin build dependencies, once
(cd Namo.Plugin.InPlayerEpisodePreview && npm install)

# Test media, once for all servers
e2e/server/gen-media.sh

# Server: start it, run the wizard, add user, libraries, collection, playlist, save a snapshot
e2e/server/jf-use.sh 12
e2e/server/provision.sh 12

# Plugin: build it, install it into the server, check it loaded
e2e/deploy.sh 12

# Tests. The first run also installs Playwright and Chromium
e2e/run.sh 12
```

For the other servers, repeat `jf-use.sh`, `provision.sh`, `deploy.sh` and `run.sh` with `1010` and `1011`.

Everything generated stays in `e2e/server/` and is gitignored.

On Debian or Ubuntu, Chromium may report missing system libraries. Install them once:

```bash
(cd e2e && sudo npx playwright install-deps chromium)
```

## Day to day

| Command | What it does |
|---|---|
| `e2e/deploy.sh 12` | Build the plugin, install it, restart the server. Needed after every code change, also for TypeScript |
| `e2e/run.sh 12` | Reset the server to its snapshot, run all tests |
| `e2e/run.sh 12 -g "season"` | Same, only matching tests. Extra args go to `playwright test` |
| `e2e/run.sh 12 --headed` | Same, in a visible browser. Also `--ui` and `--debug` |
| `(cd e2e && npx playwright show-report)` | HTML report of the last run |
| `e2e/server/jf-reset.sh 12` | Back to the snapshot, keeps the deployed plugin |
| `e2e/server/jf-use.sh 12` | Switch to that server, stops the others |

Before a release, all servers, strictly one after another:

```bash
for v in 1010 1011 12; do e2e/deploy.sh $v && e2e/run.sh $v; done
```

Web UI: `http://localhost:8710`, `8711` or `8712`, user `dev`, password `dev`. Non-admin users for the tests: `viewer` (all libraries) and `restricted` (only Movies), password = name.

Rules:

- Start or switch servers only with `jf-use.sh`, never with `docker compose up` or `docker start`.
- Always pass `--project=<server>` when you call `playwright test` directly. Without it, the tests hit all three ports, and two servers are stopped.
- Tests with `test.fail` pin known plugin bugs. Once a bug is fixed, Playwright reports its test as passing unexpectedly. Then remove that `test.fail` line.
- Tests run on the plugin's default list view, Normal: all entries open, no ▶ in the title row. A test for ▶ or for entries that open on click gets the tag `@minimal` (`{ tag: minimalView }` from `lib/test.ts`). The `pluginConfig` fixture then sets the Minimal view before the page loads.
- Tests run in jellyfin-web's desktop layout. A test for the TV layout gets the tag `@tv` (`{ tag: tvLayout }` from `lib/test.ts`). The `page` fixture then sets the layout before the page loads. Drive it with the keyboard like a remote: arrow keys move the focus, Enter clicks, Escape is back. `openPreviewWithRemote` in `lib/player.ts` opens the popup without the mouse.

## Server on another machine

The tests only need the server's URL. They log in as `dev` and read the API key and ids through the API. So the servers can run on another machine, for example a VM. `e2e/deploy.sh` and `e2e/run.sh` can't reach that machine, so these steps replace them.

On the server machine (needs Docker, bash, curl, jq, python3, ffmpeg), with a copy of `e2e/server/`:

```bash
e2e/server/gen-media.sh
e2e/server/jf-use.sh 12
e2e/server/provision.sh 12
```

Build on your PC, then copy the DLL over. The target folder is `net8.0` for `1010`, `net9.0` for `1011`, `net10.0` for `12`:

```bash
cd Namo.Plugin.InPlayerEpisodePreview
dotnet build Namo.Plugin.InPlayerEpisodePreview.csproj -c Release -p:JellyfinVersion=12.0.0   # 10.10.7, 10.11.0 or 12.0.0
scp bin/Release/net10.0/Namo.Plugin.InPlayerEpisodePreview.dll <server>:/tmp/
```

Install it on the server machine. The last argument is `<PluginVersion>` from the `.csproj`, with a fourth part:

```bash
e2e/server/install-plugin.sh 12 /tmp/Namo.Plugin.InPlayerEpisodePreview.dll 2.5.0.0
```

Before each test run, reset on the server machine:

```bash
e2e/server/jf-reset.sh 12
```

Then run the tests on your PC:

```bash
cd e2e
npm ci
npx playwright install chromium
JF_HOST=<server> npx playwright test --project=12
```

## Troubleshooting

| Message | Fix |
|---|---|
| `Login as dev on http://…:8712 failed` | Server stopped or not provisioned. Run `jf-use.sh` and `provision.sh` |
| `No API key "e2e"`, `No BoxSet …`, `No Playlist …`, `No user …` | Provisioning was incomplete, or the snapshot is older than that part. Run `provision.sh` again, it skips finished parts |
| `provision.sh sets up one intro` | Snapshot is older than the Local Intros setup. Run `provision.sh <server>` again |
| `no item at /media/folders/…`, no group "Folder Test Playlist" | Media or snapshot is older than the folder library. Run `gen-media.sh`, then `provision.sh <server>` |
| `no item at /media/bulk/…` | Media or snapshot is older than the library "Bulk Videos". Run `gen-media.sh`, then `provision.sh <server>` |
| `Plugin not active` | Run `e2e/deploy.sh <server>` |
| `no snapshots/<server>-config.tgz` | Run `provision.sh <server>` |
| `jf-<server> not answering` | See `docker logs jf-<server>`. A first start can take minutes on a slow machine |

## Clean up

```bash
cd e2e/server
docker compose --profile 1010 --profile 1011 --profile 12 down
rm -rf 1010 1011 12 clips media snapshots
```

The last active server otherwise starts again after a reboot (`restart: unless-stopped`).
