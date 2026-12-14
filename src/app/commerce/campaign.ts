// Campaign discount (T131): what the storefront shows of it (the panel's helpers are in
// campaign-panel.ts, outside the initial bundle).
// The API applies it (piuma-backend src/campaign.ts, invariant 22): every price the shop shows or
// charges comes from GET /products, POST /cart/quote and the order. Framework-free so node --test
// can load it (tests/campaign.test.ts).

/** settings.campaign of GET/PUT /admin/settings. */
export interface CampaignSettings {
  enabled: boolean;
  /** Whole percentage off every product, 1 to 90. */
  percent: number;
  /** Banner text, up to 60 characters. */
  label: string;
  /** ISO instants; absent = no limit on that side. */
  startsAt?: string;
  endsAt?: string;
}
/** The campaign running now, from GET /products (null when none runs). */
export interface PublicCampaign {
  percent: number;
  label: string;
  endsAt: string | null;
}
/** What an order was priced with. */
export interface AppliedCampaign {
  percent: number;
  label: string;
}

/** "−15%" on cards and the product page (a real minus sign). */
export const discountBadge = (percent: number) => `\u2212${percent}%`;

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
/** The strip above the shop: "15% OFF en toda la tienda · hasta el 31/12". */
export function bannerText(c: PublicCampaign) {
  return [c.label, endsText(c.endsAt)].filter(Boolean).join(" · ");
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
