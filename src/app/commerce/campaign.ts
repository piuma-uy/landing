// Campaign discount (T131, T132): what the storefront shows of it (the panel's helpers are in
// campaign-panel.ts, outside the initial bundle).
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
/**
 * The shop's notice, "15% menos pagando por transferencia · hasta el 31/12", in three parts so
 * only the figure carries the accent: what comes before the percentage, the percentage as the
 * label writes it ("15%") and the rest. A label without it is all `before`.
 */
export function noticeParts(c: PublicCampaign) {
  const text = [c.label, endsText(c.endsAt)].filter(Boolean).join(" · ");
  const figure = `${c.percent}%`;
  const at = text.indexOf(figure);
  return at < 0
    ? { before: text, figure: "", after: "" }
    : {
        before: text.slice(0, at),
        figure,
        after: text.slice(at + figure.length),
      };
}
/** "15% menos por transferencia" / "15% menos": the discount in a few words. */
export const discountText = (c: {
  percent: number;
  appliesTo?: CampaignScope;
}) => `${c.percent}% menos` + (transferOnly(c) ? " por transferencia" : "");
/** "15% menos · hasta el 31/12": under a transfer price, which already says "por transferencia". */
export const offerNote = (c: PublicCampaign) =>
  [`${c.percent}% menos`, endsText(c.endsAt)].filter(Boolean).join(" · ");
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
