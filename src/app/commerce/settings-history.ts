// Settings change history (T27 contract, GET /admin/settings/history) and the bank details
// alert above the panel. The sentences of the compact list are in settings-history-items.ts, which
// only the panel's chunk loads (T131). Framework-free so node --test can load it.

export interface SettingsChange {
  field: string;
  before?: unknown;
  after?: unknown;
}
export interface SettingsHistoryEntry {
  version: number;
  changedAt: string;
  /** Cognito sub (or local user id in Docker). */
  changedBy: string;
  changedByEmail: string | null;
  changes: SettingsChange[];
  /** Bank details, WhatsApp number or shop mail changed (and was mailed). */
  sensitive: boolean;
  shopEmail: string | null;
}
export interface SettingsHistoryPage {
  items: SettingsHistoryEntry[];
  nextCursor?: string;
}

export const BANK_FIELD = "transfer.instructions";
/** Days the bank details alert stays above the panel. */
export const ALERT_DAYS = 7;
const DAY_MS = 86_400_000;
/** Pages read at most to find a bank change of the last ALERT_DAYS (50 entries each). */
export const ALERT_MAX_PAGES = 5;

/** Who made the change: the administrator mail when the API knew it. */
export function changedBy(entry: SettingsHistoryEntry) {
  return entry.changedByEmail || entry.changedBy;
}

const recent = (entry: SettingsHistoryEntry, now: number) =>
  now - new Date(entry.changedAt).getTime() < ALERT_DAYS * DAY_MS;

/** Newest bank details change of the last ALERT_DAYS days, or null. Entries come newest first. */
export function bankChange(entries: SettingsHistoryEntry[], now: number) {
  const entry = entries.find(
    (e) =>
      recent(e, now) &&
      e.sensitive &&
      e.changes.some((c) => c.field === BANK_FIELD),
  );
  return entry ? { changedAt: entry.changedAt, by: changedBy(entry) } : null;
}

/** Another page could still hold a change of the last ALERT_DAYS days (and none was found yet). */
export function needsOlder(
  entries: SettingsHistoryEntry[],
  nextCursor: string | undefined,
  now: number,
) {
  if (!nextCursor || bankChange(entries, now)) return false;
  const oldest = entries.at(-1);
  return !oldest || recent(oldest, now);
}
