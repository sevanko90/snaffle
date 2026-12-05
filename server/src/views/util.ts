import { raw } from 'hono/html';
import { HIGHLIGHT_END, HIGHLIGHT_START } from '../store/items.ts';

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** Renders an FTS snippet: escapes everything, then turns the match markers into <mark>. */
export function highlighted(snippet: string) {
  const html = escapeHtml(snippet)
    .split(HIGHLIGHT_START).join('<mark>')
    .split(HIGHLIGHT_END).join('</mark>');
  return raw(html);
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export const formatDate = (unix: number) => dateFmt.format(new Date(unix * 1000));
export const formatDateTime = (unix: number) => timeFmt.format(new Date(unix * 1000));

/** "just now", "40 minutes ago", "3 days ago"; older than a month gives the date. */
export function timeAgo(unix: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - unix));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return unit(Math.floor(s / 60), 'minute');
  if (s < 86400) return unit(Math.floor(s / 3600), 'hour');
  if (s < 30 * 86400) return unit(Math.floor(s / 86400), 'day');
  return `on ${formatDate(unix)}`;
}

export function hostname(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function formatBytes(n: number | null): string {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
