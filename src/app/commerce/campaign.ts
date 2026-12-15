// Campaign discount (T131, T132; the look is T134's "precios lado a lado"): what the storefront
// shows of it (the panel's helpers are in campaign-panel.ts, outside the initial bundle).
// The API applies it (piuma-backend src/campaign.ts, invariant 22): every price the shop shows or
// charges comes from GET /products, POST /cart/quote and the order. Framework-free so node --test
// can load it (tests/campaign.test.ts).

/** Who gets the discount (T132): every payment method, or only a bank transfer. */
export type CampaignScope = "all" | "transfer";
/** settings.campaign of GET/PUT /admin/settings. */
export interface CampaignSettings {
  enabled: boolean;
  /** Whole percentage off every product, 1 to 90. */
  percent: number;
  /** The shop's notice text, up to 60 characters. */
  label: string;
  /** Absent from an API before T132 (every payment). */
  appliesTo?: CampaignScope;
  /** ISO instants; absent = no limit on that side. */
  startsAt?: string;
  endsAt?: string;
}
/** The campaign running now, from GET /products (null when none runs). */
export interface PublicCampaign {
  percent: number;
  label: string;
  endsAt: string | null;
  appliesTo?: CampaignScope;
}
/** What an order was priced with. */
export interface AppliedCampaign {
  percent: number;
  label: string;
  appliesTo?: CampaignScope;
}
/** A campaign only for orders paid by bank transfer: card pays the list price. */
export const transferOnly = (
  c: { appliesTo?: CampaignScope } | null | undefined,
) => c?.appliesTo === "transfer";

/** Uruguay has had no daylight saving time since 2015: UTC−3 all year. */
export const UY_OFFSET_MS = 3 * 3_600_000;
export const pad = (n: number) => String(n).padStart(2, "0");
/** The wall clock of an instant in Montevideo, as UTC fields of a shifted Date. */
export const uyClock = (iso: string) => new Date(Date.parse(iso) - UY_OFFSET_MS);

/**
 * "hasta el 31/12" when the campaign ends at midnight (the last day is the one before), "hasta el
 * 20/12 a las 18:00" otherwise; "" without an end.
 */
export function endsText(endsAt: string | null | undefined) {
  if (!endsAt || Number.isNaN(Date.parse(endsAt))) return "";
  const d = uyClock(endsAt);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) {
    const last = new Date(d.getTime() - 1);
    return `hasta el ${pad(last.getUTCDate())}/${pad(last.getUTCMonth() + 1)}`;
  }
  return `hasta el ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} a las ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];
/** The last day the campaign runs, in Montevideo: the day before when it ends at midnight. */
const lastDay = (endsAt: string) => {
  const d = uyClock(endsAt);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0
    ? new Date(d.getTime() - 1)
    : d;
};
/**
 * A text of the notice nobody typed: what the panel suggests for either scope ("15% menos pagando
 * por transferencia", "15% menos en toda la tienda") or T131 suggested ("15% OFF en toda la
 * tienda"), with any percentage. The shop then writes the headline itself from the campaign.
 */
export const isSuggestedLabel = (label: string) =>
  /^(\d+% (menos pagando por transferencia|menos en toda la tienda|OFF en toda la tienda))?$/.test(
    label.trim(),
  );
export const capitalized = (s: string) =>
  s.charAt(0).toUpperCase() + s.slice(1);
/**
 * The shop's notice (T134): a headline and a second line, both from the campaign.
 * - Headline: "En diciembre, 15% menos por transferencia" ("… en toda la tienda" for every
 *   payment). The month is said only when the campaign's last day falls in the month we are in
 *   (Montevideo): with no end, or one in a later month, it is just "15% menos por transferencia".
 *   A text the administrator typed in "Texto del aviso" replaces the headline as it is.
 * - Second line: until when and what a card pays, "Hasta el 31/12 · con tarjeta, el precio de
 *   lista" ("… con tarjeta o por transferencia" for every payment); without an end, only the
 *   second half.
 */
export function noticeText(c: PublicCampaign, now: number) {
  const transfer = transferOnly(c);
  let headline = c.label.trim();
  if (isSuggestedLabel(headline)) {
    const today = new Date(now - UY_OFFSET_MS);
    const last =
      c.endsAt && !Number.isNaN(Date.parse(c.endsAt)) ? lastDay(c.endsAt) : null;
    const thisMonth =
      !!last &&
      last.getUTCMonth() === today.getUTCMonth() &&
      last.getUTCFullYear() === today.getUTCFullYear();
    headline =
      (thisMonth ? `En ${MONTHS[last!.getUTCMonth()]}, ` : "") +
      `${c.percent}% menos ` +
      (transfer ? "por transferencia" : "en toda la tienda");
  }
  const sub = capitalized(
    [
      endsText(c.endsAt),
      transfer
        ? "con tarjeta, el precio de lista"
        : "con tarjeta o por transferencia",
    ]
      .filter(Boolean)
      .join(" · "),
  );
  return { headline, sub };
}
/** "Hasta el 31/12": until when, as a line of its own; "" without an end. */
export const untilText = (endsAt: string | null | undefined) =>
  capitalized(endsText(endsAt));
/** "15% menos por transferencia" / "15% menos": the discount in a few words. */
export const discountText = (c: {
  percent: number;
  appliesTo?: CampaignScope;
}) => `${c.percent}% menos` + (transferOnly(c) ? " por transferencia" : "");
/** What a campaign took off an order: "15% menos por transferencia" and the amount saved. Null
 * for an order without a discount (a card order during a transfer-only campaign, T132). */
export function orderDiscount(o: {
  items: { quantity: number; priceMinor: number; listPriceMinor?: number }[];
  campaign?: AppliedCampaign;
}) {
  const savedMinor = savingsOf(o.items);
  return o.campaign && savedMinor > 0
    ? { text: discountText(o.campaign), savedMinor }
    : null;
}
/** List minus charged over lines that carry both (an order): "Ahorraste $ X". */
export const savingsOf = (
  lines: { quantity: number; priceMinor: number; listPriceMinor?: number }[],
) =>
  lines.reduce(
    (n, l) =>
      n + Math.max(0, (l.listPriceMinor ?? l.priceMinor) - l.priceMinor) * l.quantity,
    0,
  );
