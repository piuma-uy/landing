// The compact list of settings changes in Configuración (T62): one sentence per save, values
// before → after. Only the panel's deferred chunk loads it (moved out of settings-history.ts in
// T131 to keep the initial bundle under budget). Framework-free so node --test can load it.
import type { TransferInstructions } from "./transfer";
import type { CampaignSettings } from "./campaign";
import { BANK_FIELD, type SettingsHistoryEntry } from "./settings-history";

const LABELS: Record<string, string> = {
  [BANK_FIELD]: "Datos bancarios",
  "contact.whatsappNumber": "WhatsApp de Piuma",
  "notifications.shopEmail": "Mail de Piuma",
  "notifications.whatsappEnabled": "Avisos por WhatsApp",
  "transfer.enabled": "Ofrecer transferencia",
  "transfer.holdHours": "Horas de reserva por transferencia",
  card: "Pago con tarjeta",
  orders: "Pedidos sin pagar",
  shipping: "Envíos",
  campaign: "Campaña",
};

/** Account number with everything but its last 4 digits hidden: "•••• 4321". */
export function maskAccount(accountNumber: string | null | undefined) {
  const digits = (accountNumber ?? "").replace(/[^0-9A-Za-z]/g, "");
  if (!digits) return "";
  return "•••• " + digits.slice(-4);
}

function bankSummary(value: unknown) {
  const i = value as Partial<TransferInstructions> | null;
  if (!i || typeof i !== "object") return "Sin datos";
  const parts = [
    i.bank,
    i.accountType,
    maskAccount(i.accountNumber),
    i.holder,
    i.currency,
  ].filter((p): p is string => !!p && typeof p === "string");
  if (i.note) parts.push(`nota: «${i.note}»`);
  return parts.join(" · ") || "Sin datos";
}

/** "01/01 00:00" in Montevideo, with the formatters of when(). */
function dayTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const [, m, d] = DAY_KEY.format(date).split("-");
  return `${d}/${m} ${TIME.format(date)}`;
}
/** "Activa · 15% · sólo transferencia · «15% menos pagando por transferencia» · hasta 01/01
 * 00:00" or "Apagada" (T131; the scope since T132, absent in older entries). */
function campaignSummary(value: unknown) {
  const c = value as Partial<CampaignSettings> | null;
  if (!c || typeof c !== "object") return "Apagada";
  return [
    c.enabled ? "Activa" : "Apagada",
    c.percent ? `${c.percent}%` : "",
    c.appliesTo === "transfer"
      ? "sólo transferencia"
      : c.appliesTo === "all"
        ? "todos los pagos"
        : "",
    c.label ? `«${c.label}»` : "",
    c.startsAt ? `desde ${dayTime(c.startsAt)}` : "",
    c.endsAt ? `hasta ${dayTime(c.endsAt)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function shown(field: string, value: unknown) {
  if (field === BANK_FIELD) return bankSummary(value);
  if (field === "campaign") return campaignSummary(value);
  if (field === "notifications.whatsappEnabled")
    return value ? "Activados" : "Apagados";
  if (value === null || value === undefined || value === "")
    return field === "contact.whatsappNumber" ? "Sin número" : "Sin mail";
  return String(value);
}

const DAY_MS = 86_400_000;

// Compact history (T62): one sentence per save, "Vos cambiaste el WhatsApp", with the time in
// Montevideo and, for the values the API records, a short before → after.

/** What changed, as Piuma says it; reservations and limits share one name. */
const NOUNS: Record<string, string> = {
  [BANK_FIELD]: "los datos bancarios",
  "contact.whatsappNumber": "el WhatsApp",
  "notifications.shopEmail": "el mail",
  "notifications.whatsappEnabled": "los avisos por WhatsApp",
  "transfer.enabled": "el pago por transferencia",
  "transfer.holdHours": "las reservas y límites",
  card: "las reservas y límites",
  orders: "las reservas y límites",
  shipping: "los envíos",
  campaign: "la campaña",
};
const SHORT: Record<string, string> = {
  [BANK_FIELD]: "Datos bancarios",
  "contact.whatsappNumber": "WhatsApp",
  "notifications.shopEmail": "Mail",
  "notifications.whatsappEnabled": "Avisos por WhatsApp",
  campaign: "Campaña",
};

/** "a", "a y b", "a, b y c". */
export function listJoin(items: string[]) {
  return items.length < 2
    ? (items[0] ?? "")
    : items.slice(0, -1).join(", ") + " y " + items.at(-1);
}

/** Who saved, as a name for the sentence: "Vos" for the signed-in administrator. */
export function who(entry: SettingsHistoryEntry, myEmail: string | null) {
  const email = entry.changedByEmail;
  if (email && myEmail && email.toLowerCase() === myEmail.toLowerCase())
    return { name: "Vos", me: true };
  return { name: email || "Alguien del equipo", me: false };
}

const DAY_KEY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Montevideo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const TIME = new Intl.DateTimeFormat("es-UY", {
  timeZone: "America/Montevideo",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "hoy a las 15:40", "ayer a las 9:05", "el 26/10 a las 15:40" (with the year if not this one). */
export function when(iso: string, now: number) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const day = DAY_KEY.format(date);
  const at = " a las " + TIME.format(date);
  if (day === DAY_KEY.format(now)) return "hoy" + at;
  if (day === DAY_KEY.format(now - DAY_MS)) return "ayer" + at;
  const [y, m, d] = day.split("-");
  return `el ${d}/${m}${y === DAY_KEY.format(now).slice(0, 4) ? "" : "/" + y}${at}`;
}

function value(field: string, v: unknown) {
  if (field === "contact.whatsappNumber" && typeof v === "string") {
    const uy = /^\+598(\d{2})(\d{3})(\d{3})$/.exec(v);
    if (uy) return `+598 ${uy[1]} ${uy[2]} ${uy[3]}`;
  }
  return shown(field, v);
}

/**
 * One save of the settings for the compact list: "Vos cambiaste el WhatsApp", when, and a short
 * before → after for the values the API keeps (account number masked). null for a save that
 * changed nothing.
 */
export function historyItem(
  entry: SettingsHistoryEntry,
  myEmail: string | null,
  now: number,
) {
  if (!entry.changes.length) return null;
  const by = who(entry, myEmail);
  const nouns = [
    ...new Set(entry.changes.map((c) => NOUNS[c.field] ?? "la configuración")),
  ];
  return {
    version: entry.version,
    who: by.name,
    what: (by.me ? "cambiaste " : "cambió ") + listJoin(nouns),
    when: when(entry.changedAt, now),
    sensitive: entry.sensitive,
    details: entry.changes.flatMap((c) =>
      "before" in c || "after" in c
        ? [
            {
              label: SHORT[c.field] ?? LABELS[c.field] ?? "Cambio",
              before: value(c.field, c.before),
              after: value(c.field, c.after),
            },
          ]
        : [],
    ),
  };
}
