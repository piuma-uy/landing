// Campaign discount (T131, T132), Configuración → «Campaña»: limits, scope, Montevideo dates,
// status and the preview of the discount. Only the panel loads it (deferred chunk). Framework-free
// so node --test can load it (tests/campaign.test.ts).
import {
  pad,
  uyClock,
  type CampaignScope,
  type CampaignSettings,
} from "./campaign";

export const PERCENT_MIN = 1;
export const PERCENT_MAX = 90;
export const LABEL_MAX = 60;
/** The notice the panel suggests: "15% menos pagando por transferencia", or "15% menos en toda la
 * tienda" for a campaign on every payment. Plain words, no capitals. */
export const suggestedLabel = (
  percent: number,
  appliesTo: CampaignScope = "all",
) =>
  appliesTo === "transfer"
    ? `${percent}% menos pagando por transferencia`
    : `${percent}% menos en toda la tienda`;
/** The texts a campaign's label may carry without anybody having typed them: the suggestion of
 * either scope (and T131's). Changing the scope replaces them with the new suggestion. */
export const isSuggestedLabel = (label: string, percent: number) =>
  [
    "",
    suggestedLabel(percent, "all"),
    suggestedLabel(percent, "transfer"),
    `${percent}% OFF en toda la tienda`,
  ].includes(label.trim());
/** "A quién se aplica": the two scopes as the panel offers them. */
export const SCOPES: { value: CampaignScope; label: string; hint: string }[] = [
  {
    value: "all",
    label: "Todos los pagos",
    hint: "Tarjeta y transferencia pagan el precio con descuento.",
  },
  {
    value: "transfer",
    label: "Sólo transferencia",
    hint: "Con tarjeta se paga el precio de lista; por transferencia, el precio con descuento.",
  },
];
export const scopeLabel = (appliesTo: CampaignScope | undefined) =>
  appliesTo === "transfer" ? "Sólo transferencia" : "Todos los pagos";

/** "31/12 18:00" in Montevideo; "" without a valid instant. */
export function uyDateTime(iso: string | null | undefined) {
  if (!iso || Number.isNaN(Date.parse(iso))) return "";
  const d = uyClock(iso);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** "empieza el 15/12 a las 00:00" (Montevideo); "" without a start. */
export function startsText(startsAt: string | null | undefined) {
  if (!startsAt || Number.isNaN(Date.parse(startsAt))) return "";
  const d = uyClock(startsAt);
  return `empieza el ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} a las ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** `<input type="datetime-local">` value of an instant, in Montevideo time; "" without one. */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso || Number.isNaN(Date.parse(iso))) return "";
  const d = uyClock(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** A datetime-local value read as Montevideo time, for the API ("…T00:00:00-03:00"); null when
 * blank or not a date. */
export function fromLocalInput(value: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value?.trim() ?? "");
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00`;
  return Number.isNaN(Date.parse(iso)) || toLocalInput(iso) !== value!.trim().slice(0, 16)
    ? null
    : iso;
}

export type CampaignState = "off" | "scheduled" | "running" | "ended";
/** The API's rule: running while enabled and startsAt ≤ now < endsAt. */
export function campaignState(
  c: Pick<CampaignSettings, "enabled" | "startsAt" | "endsAt">,
  now: number,
): CampaignState {
  if (!c.enabled) return "off";
  if (c.startsAt && now < Date.parse(c.startsAt)) return "scheduled";
  if (c.endsAt && now >= Date.parse(c.endsAt)) return "ended";
  return "running";
}
export const STATE_LABELS: Record<CampaignState, string> = {
  off: "Apagada",
  scheduled: "Programada",
  running: "En curso",
  ended: "Terminada",
};

/**
 * The panel's preview only ("Un producto de $ 3.900 queda en $ 3.315"): the same rule as the API
 * (list × (100 − percent) / 100, whole pesos, half up, never dearer nor free), which is the one that
 * prices and charges. Never used for a price the buyer sees.
 */
export function previewMinor(listMinor: number, percent: number) {
  const exact = listMinor * (100 - percent);
  let pesos = Math.floor((exact + 5000) / 10000);
  if (pesos * 100 > listMinor) pesos = Math.floor(exact / 10000);
  return Math.min(listMinor, Math.max(100, pesos * 100));
}
/** Example list price of the preview: $ 3.900. */
export const PREVIEW_LIST_MINOR = 390000;
