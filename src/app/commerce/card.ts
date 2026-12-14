// Mercado Pago Checkout Pro (T20 contract). Framework-free so node --test can load it.
// The browser only starts the hosted checkout and shows what GET /orders/{id} says: the
// return URL and its query params never mark anything paid.
import type { PaymentMethods } from "./transfer";

/** Minimal order shape this module reads. */
export interface CardOrder {
  id: string;
  status: string;
  paymentMethod: string;
  cardStatus?: "pending" | "failed";
}
export interface Checkout {
  checkoutId: string;
  redirectUrl: string;
}
export type CardRequest = <T>(
  path: string,
  method?: string,
  body?: unknown,
  headers?: Record<string, string>,
) => Promise<T>;
/** What the return page shows; only the API order decides it. */
export type PaymentState =
  | "paid"
  | "pending"
  | "failed"
  | "transfer"
  | "cancelled";

export function cardOffered(methods: PaymentMethods | null) {
  return !!methods?.card.enabled && methods.card.provider === "mercadopago";
}

const ORDER_ID = /^[a-f0-9]{64}$/;
/** Mercado Pago comes back to /pago?order=<id>&result=…; /pago/aprobado|pendiente|rechazado too. */
const RETURN_PATH = /^\/pago(?:\/(?:aprobado|pendiente|rechazado))?\/?$/;
export function paymentReturn(url: URL) {
  const orderId = url.searchParams.get("order") ?? "";
  return RETURN_PATH.test(url.pathname) && ORDER_ID.test(orderId)
    ? orderId
    : null;
}

export function paymentState(order: CardOrder): PaymentState {
  if (order.status === "paid") return "paid";
  if (order.status === "cancelled") return "cancelled";
  if (order.status === "pending_transfer") return "transfer";
  return order.cardStatus === "failed" ? "failed" : "pending";
}

/** Hosts of Mercado Pago's hosted checkout (Checkout Pro init_point and its sandbox). */
export const CHECKOUT_HOSTS = [
  "www.mercadopago.com.uy",
  "sandbox.mercadopago.com.uy",
  "mercadopago.com.uy",
];
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

/**
 * Only the hosted checkout of Mercado Pago is followed, plus the local simulator when the API
 * itself is local (Docker): an unexpected URL from a misconfigured API is not opened (FE-04).
 */
export function checkoutUrl(checkout: Checkout | undefined, apiBaseUrl = "") {
  try {
    const url = new URL(checkout?.redirectUrl ?? "");
    if (url.protocol === "https:" && CHECKOUT_HOSTS.includes(url.hostname))
      return url.href;
    const localApi = LOCAL_HOSTS.includes(
      URL.canParse(apiBaseUrl) ? new URL(apiBaseUrl).hostname : "",
    );
    return localApi &&
      LOCAL_HOSTS.includes(url.hostname) &&
      (url.protocol === "http:" || url.protocol === "https:")
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Short polling with growing waits (~30 s in total) while the webhook arrives. */
export const POLL_DELAYS = [0, 1000, 1500, 2500, 4000, 6000, 8000, 10000];
export async function pollOrder<T extends CardOrder>(
  load: () => Promise<T>,
  options: {
    delays?: number[];
    sleep?: (ms: number) => Promise<void>;
    onUpdate?: (order: T) => void;
  } = {},
) {
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let order: T | undefined;
  for (const ms of options.delays ?? POLL_DELAYS) {
    if (ms) await sleep(ms);
    order = await load();
    options.onUpdate?.(order);
    if (paymentState(order) !== "pending") break;
  }
  return order!;
}

export class CardApi {
  private readonly request: CardRequest;
  private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  private readonly newKey: () => string;
  constructor(
    request: CardRequest,
    storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
    newKey: () => string,
  ) {
    this.request = request;
    this.storage = storage;
    this.newKey = newKey;
  }
  order<T extends CardOrder>(orderId: string) {
    return this.request<T>("/orders/" + encodeURIComponent(orderId));
  }
  /** Same preference on every call for the order; the API charges its snapshot total. */
  checkout(orderId: string) {
    return this.request<Checkout>(
      "/orders/" + encodeURIComponent(orderId) + "/payment",
      "POST",
      {},
    );
  }
  /**
   * Card rejected: move the same order (and its reservation) to bank transfer. One key per
   * order, kept until the answer arrives, so a retry after a timeout replays it; dropped once
   * the API answered (2xx or 4xx), since the outcome is then known.
   */
  async switchToTransfer<T extends CardOrder>(
    orderId: string,
    /** The transfer total the buyer was shown (T132, `transferSwitch.totalMinor`): the API
     * refuses with 409 PRICE_CHANGED when the switch would leave another. */
    expectedTotalMinor?: number,
  ) {
    const slot = "piuma-switch-" + orderId;
    let key = this.storage.getItem(slot);
    if (!key) {
      key = this.newKey();
      this.storage.setItem(slot, key);
    }
    try {
      const order = await this.request<T>(
        "/orders/" + encodeURIComponent(orderId) + "/payment-method",
        "POST",
        {
          paymentMethod: "transfer",
          ...(expectedTotalMinor === undefined ? {} : { expectedTotalMinor }),
        },
        { "Idempotency-Key": key },
      );
      this.storage.removeItem(slot);
      return order;
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      if (typeof status === "number" && status >= 400 && status < 500)
        this.storage.removeItem(slot);
      throw e;
    }
  }
}
