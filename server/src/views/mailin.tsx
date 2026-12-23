import type { Folder } from '../store/folders.ts';
import { picturesAddress, type MailInSettings } from '../mailin/settings.ts';
import type { MailInStatus } from '../mailin/watcher.ts';
import { DefaultSubmit, FolderSelect } from './components.tsx';
import { formatDateTime, timeAgo } from './util.ts';
import { Flash } from './layout.tsx';

// Settings → Email in: the mailbox Snaffle reads, the address to send to, who may send, and
// where the notes go. One form; its buttons save, test the sign-in or make a new alias.

export type MailInView = {
  settings: MailInSettings;
  /** The address mail must go to ('' until set up). */
  address: string;
  status: MailInStatus;
  folders: Folder[];
  /** What was typed, when the form came back with an error. */
  error?: string;
  message?: string;
  draft?: Partial<{ password: string; host: string; port: string; username: string; addressMode: string; baseAddress: string; ownAddress: string; senders: string; enabled: boolean; folderId: number | null }>;
};

/**
 * The status line. While it's connecting it asks again every 2 seconds (htmx swaps in the
 * answer), so the page shows the outcome without a reload.
 */
export function MailInStatusLine({ view }: { view: MailInView }) {
  const polling = view.settings.enabled && view.status.state === 'connecting';
  return (
    <div
      id="mail-in-status"
      class="mail-in-status"
      {...(polling ? { 'hx-get': '/settings/email-in/status', 'hx-trigger': 'load delay:2s', 'hx-swap': 'outerHTML' } : {})}
    >
      <StatusLine view={view} />
    </div>
  );
}

function StatusLine({ view }: { view: MailInView }) {
  const s = view.settings;
  const { state, retryAt } = view.status;
  const saved = s.lastSavedAt ? ` Last saved ${timeAgo(s.lastSavedAt)}: ${s.lastSavedTitle ?? 'an email'}.` : '';
  if (!s.enabled) return <p class="status info">Off. Nothing is read from the mailbox.</p>;
  if (state === 'watching') {
    return (
      <>
        <p class="status ok" role="status">Connected. Watching for mail to {view.address}.{saved}</p>
        {s.lastError && <p class="status warn">{s.lastError}</p>}
      </>
    );
  }
  if (state === 'connecting') return <p class="status info" role="status">Connecting…{saved}</p>;
  if (state === 'waiting') {
    return (
      <p class="status warn" role="status">
        Can't reach the mailbox{s.lastError ? `: ${s.lastError}` : '.'} Trying again {retryAt ? `at ${formatDateTime(Math.floor(retryAt / 1000))}` : 'soon'}.
      </p>
    );
  }
  return <p class="status error" role="alert">{s.lastError ?? 'Stopped.'}</p>;
}

export function MailInSection({ view }: { view: MailInView }) {
  const s = view.settings;
  const d = view.draft ?? {};
  const mode = d.addressMode ?? s.addressMode;
  const folderId = d.folderId !== undefined ? d.folderId : s.folderId;
  return (
    <section id="email-in" class="mail-in">
      <h2>Email in</h2>
      <p class="hint">
        Forward emails (invoices, receipts, bookings) to a Snaffle address and each becomes a note, with its PDFs and pictures.
        Snaffle signs in to a mailbox of yours and reads only mail sent to that address; it moves each one it saves to a
        folder there named Snaffled.
      </p>
      <Flash error={view.error} message={view.message} />
      {s.host && !view.error && <MailInStatusLine view={view} />}

      <form method="post" action="/settings/email-in" class="stack card">
        <DefaultSubmit />
        <label class="check">
          <input type="checkbox" name="enabled" value="1" checked={d.enabled ?? s.enabled} /> Save emails sent to my Snaffle address
        </label>

        <fieldset class="mail-in-group">
          <legend>Mailbox</legend>
          <p class="hint">
            Use an app password (made in your mail provider's security settings), not your main one. The server must accept
            IMAP over TLS.
          </p>
          <div class="mail-in-server">
            <label>
              IMAP server
              <input name="host" value={d.host ?? s.host} placeholder="imap.example.com" autocomplete="off" spellcheck={false} />
            </label>
            <label class="mail-in-port">
              Port
              <input name="port" value={d.port ?? String(s.port)} inputmode="numeric" pattern="[0-9]*" />
            </label>
          </div>
          <label>
            Username
            <input name="username" value={d.username ?? s.username} placeholder="Usually your email address" autocomplete="off" spellcheck={false} />
          </label>
          <label>
            App password
            <input
              type="password"
              name="password"
              value={d.password || undefined}
              autocomplete="new-password"
              placeholder={s.hasPassword ? 'Saved (leave empty to keep it)' : ''}
            />
          </label>
        </fieldset>

        <fieldset class="mail-in-group">
          <legend>Snaffle address</legend>
          {view.address && (
            <div class="key-box">
              <code id="mail-in-address">{view.address}</code>
              <button type="button" class="small" data-copy="#mail-in-address">Copy</button>
              {mode === 'alias' && (
                <button
                  type="submit"
                  class="small quiet"
                  name="action"
                  value="regenerate"
                  data-confirm="Make a new address? Mail sent to the old one will no longer be saved."
                >
                  New address
                </button>
              )}
            </div>
          )}
          {view.address && (
            <p class="hint">
              Add +p or -p before the @ to also fetch pictures the email shows from the web:{' '}
              <code>{picturesAddress(view.address)}</code>. They're fetched once, as the note is saved; the sender may see
              that, and your server's address.
            </p>
          )}
          <label class="check">
            <input type="radio" name="addressMode" value="alias" checked={mode === 'alias'} /> A secret + address made from mine
          </label>
          <div class="mail-in-option">
            <input
              name="baseAddress"
              value={d.baseAddress ?? s.baseAddress}
              placeholder="me@example.com"
              aria-label="Your email address"
              autocomplete="off"
              spellcheck={false}
            />
            <p class="hint">Your provider must deliver mail sent to you+anything@ to you. Keep the address to yourself: anyone who has it can add notes.</p>
          </div>
          <label class="check">
            <input type="radio" name="addressMode" value="own" checked={mode === 'own'} /> An address I give
          </label>
          <div class="mail-in-option">
            <input
              name="ownAddress"
              value={d.ownAddress ?? s.ownAddress}
              placeholder="snaffle@example.com"
              aria-label="Address to save mail sent to"
              autocomplete="off"
              spellcheck={false}
            />
            <p class="hint">An alias or a mailbox of its own that delivers to the mailbox above.</p>
          </div>
        </fieldset>

        <fieldset class="mail-in-group">
          <legend>Allowed senders</legend>
          <p class="hint" id="mail-in-senders-hint">
            Optional: one address or @domain a line. Mail from anyone else is left in your inbox. A sender is only
            believed when your mail provider has checked the mail really comes from them (DMARC or DKIM).
          </p>
          <textarea
            name="senders"
            rows={4}
            placeholder="me@example.com"
            spellcheck={false}
            aria-label="Allowed senders"
            aria-describedby="mail-in-senders-hint"
          >
            {d.senders ?? s.allowedSenders.join('\n')}
          </textarea>
        </fieldset>

        <label>
          Put new notes in
          <FolderSelect folders={view.folders} selected={folderId} name="folder" label="Put new notes in" />
        </label>

        <div class="row wrap">
          {s.host && (
            <button type="submit" class="quiet danger" name="action" value="remove" data-confirm="Remove the email-in settings, password included?">
              Remove
            </button>
          )}
          <span class="spacer"></span>
          <button type="submit" name="action" value="test" data-mail-test>
            Test connection
          </button>
          <button type="submit" class="primary" name="action" value="save">Save</button>
        </div>
        <p class="mail-in-test status" role="status" aria-live="polite" hidden></p>
      </form>
    </section>
  );
}
