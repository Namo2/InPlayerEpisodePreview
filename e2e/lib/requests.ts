import { type Page, type Request } from '@playwright/test'

// Requests of a page that have no answer yet. For Jellyfin.ensureRemoteControl(): on 10.10 such a request can still replace the session.
const pending = new WeakMap<Page, Set<Request>>()
const held = new WeakSet<Request>()

/** Tracks the page's requests from now on. The page fixture calls it before the first navigation. */
export function trackRequests(page: Page): void {
    const requests = new Set<Request>()
    pending.set(page, requests)
    // A playing video keeps its media request open.
    page.on('request', request => { if (request.resourceType() !== 'media') requests.add(request) })
    const done = (request: Request): void => { requests.delete(request) }
    page.on('requestfinished', done)
    page.on('requestfailed', done)
}

/** For a request a test holds back. It hasn't reached the server, so nothing waits for it. */
export function markHeld(request: Request): void {
    held.add(request)
}

/** Waits until the requests sent so far have their answer. Gives up after the timeout, without an error. */
export async function requestsAnswered(page: Page, timeout: number = 10_000): Promise<void> {
    const requests = pending.get(page)
    if (!requests) return
    const sent = [...requests]
    const deadline = Date.now() + timeout
    while (Date.now() < deadline && sent.some(request => requests.has(request) && !held.has(request))) {
        await new Promise(resolve => setTimeout(resolve, 100))
    }
}
