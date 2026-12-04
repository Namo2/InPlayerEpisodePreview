import DOMPurify from "dompurify";

// Templates build HTML strings. Text from the server can come from other users or metadata providers.

const HTML_ENTITIES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
}

// For plain text, e.g. names
export const escapeHtml = (text: string | null | undefined): string =>
    (text ?? '').replace(/[&<>"']/g, character => HTML_ENTITIES[character])

// For descriptions. They can hold markup, jellyfin-web also keeps it and sanitizes with DOMPurify.
export const sanitizeHtml = (html: string | null | undefined): string =>
    DOMPurify.sanitize(html ?? '')
