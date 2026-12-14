import {
  Injectable,
  Injector,
  afterNextRender,
  computed,
  inject,
  isDevMode,
  signal,
} from "@angular/core";
import { RUNTIME_CONFIG } from "./config";
import { focusTitle, scrollBehavior } from "./screen";
import { CognitoAuth, decodeJwt } from "./cognito";
import { AnalyticsService } from "../services/analytics.service";
import {
  ApiError,
  OrderTransfer,
  PaymentMethods,
  Settings,
  TransferApi,
  orderCode,
  statusLabel,
  transferOffered,
  transferSearch,
  type Request as ApiRequest,
} from "./transfer";
import {
  Address,
  addressMismatch,
  Fulfillment,
  SHIPPING_CHANGED,
  ShippingOptions,
  ShippingQuote,
  defaultChoice,
  destinations,
  orderFulfillment,
  quoteBody,
  sameChoice,
  shippingInput,
} from "./shipping";
import {
  SHIPPING_PATH,
  isShippingPath,
  shippingPolicy,
} from "../core/shipping-policy";
import { type LegalId, legalIdFor, legalPage as legalInfo } from "../core/legal-pages";
import { LEGAL_LINKS } from "../core/site-env";
import {
  WITHDRAWAL_PATH,
  isWithdrawalPath,
  type WithdrawalPrefill,
} from "../core/withdrawal";
import {
  CardApi,
  Checkout,
  cardOffered,
  checkoutUrl,
  paymentReturn,
  paymentState,
  pollOrder,
} from "./card";
import {
  addUnit,
  estimateMinor,
  guestCart,
  mergeGuest,
  orderLimitProblem,
  setQuantity,
  unitCount,
} from "./cart";
import {
  CheckoutAttempts,
  clearSession,
  contactName,
  defaultPayWith,
  methodTotals,
  type MethodTotals,
  paymentMethodFor,
} from "./checkout";
import {
  EnrollmentError,
  MFA_CHECK_UNAVAILABLE,
  MFA_REQUIRED,
  MFA_UNAVAILABLE_MESSAGE,
  TotpEnrollment,
  otpauthUrl,
  totpCode,
} from "./mfa";
import type { AppliedCampaign, PublicCampaign } from "./campaign";
import {
  SettingsHistoryEntry,
  SettingsHistoryPage,
  bankChange,
  needsOlder,
  ALERT_MAX_PAGES,
} from "./settings-history";
// Only Configuración saves with it: loaded on the first save, outside the initial bundle (T109).
import type { Forms, SectionId } from "./settings-form";
import {
  ORDERS_LINK_CODES,
  ORDER_CANCELLED,
  cancelErrorMessage,
  PAYMENT_METHOD_REQUIRED,
  checkoutLimitMessage,
} from "./orders";
import {
  Failure,
  guardedFetch,
  networkFailure,
  responseFailure,
  retryable,
  shownMessage,
} from "./errors";
/** POST /orders: the total is not the one the buyer confirmed (T131); nothing was reserved. */
const PRICE_CHANGED = "PRICE_CHANGED";
export const PRICES_CHANGED_MESSAGE =
  "Los precios cambiaron mientras confirmabas (por ejemplo, terminó una promoción). Revisá el total nuevo y confirmá de nuevo.";
const SESSION_EXPIRED =
  "Tu sesión terminó. Ingresá de nuevo para seguir con tu compra.";
const apiError = (f: Failure) => new ApiError(f.message, f.status, f.code);
/**
 * The public catalog goes without a token, also when a sign-in finishes while its pages are
 * still loading: a public read must never renew or end the session (T79).
 */
const isPublicRead = (path: string, method: string) =>
  method === "GET" && /^\/products(\?|$)/.test(path);
/** The technical detail of a failure: only in the console of a development build. */
function devLog(...detail: unknown[]) {
  if (isDevMode()) console.error("[tienda]", ...detail);
}
/** Every request of the shop (API, Cognito): with a timeout, and without the browser's texts. */
const safeFetch = guardedFetch(
  (...args) => fetch(...args),
  (cause, input) => {
    devLog("Sin respuesta de", String(input), cause);
    return apiError(networkFailure());
  },
);
export interface User {
  id: string;
  email: string;
  name: string;
  admin: boolean;
}
export interface Profile {
  phone: string | null;
}
export interface Product {
  sku: string;
  productId: string;
  categoryId: string;
  name: string;
  size: string;
  color: string;
  description: string;
  image: string;
  /** Public catalog: the product's price (after the discount of a campaign for every payment,
   * T131; the list price with a transfer-only one, T132). Admin: the list price the panel edits. */
  priceMinor: number;
  /** Public catalog, while a campaign for every payment discounts it: the list price. */
  listPriceMinor?: number;
  /** Public catalog, while a transfer-only campaign discounts it (T132): what a bank transfer
   * pays for it. */
  transferPriceMinor?: number;
  /** Admin, while a campaign runs: what the shop charges for this list price (read-only). */
  campaignPriceMinor?: number;
  stock: number;
  active: boolean;
  currency: string;
  version: number;
}
export interface Line {
  sku: string;
  quantity: number;
}
export interface Order {
  id: string;
  userId: string;
  contact?: { name: string; email: string; phone: string };
  fulfillment?: string;
  items: PricedLine[];
  /** The campaign discount the order was priced with (T131); absent when none applied to it. */
  campaign?: AppliedCampaign;
  /** A card order moved to transfer with the transfer discount (T132): what its Mercado Pago
   * preference still charges. */
  cardTotalMinor?: number;
  /** GET /orders/{id}, unpaid card order (T132): what moving it to transfer would cost now. */
  transferSwitch?: TransferSwitch;
  /** Absent on orders created before shipping existed (pickup, no charge). */
  subtotalMinor?: number;
  shipping?: ShippingQuote;
  totalMinor: number;
  currency: string;
  paymentMethod: string;
  status: string;
  createdAt: string;
  cancelledBy?: string;
  cancelReason?: string;
  transfer?: OrderTransfer;
  /** Card, unpaid only: last Mercado Pago state the webhook reported. */
  cardStatus?: "pending" | "failed";
  checkout?: Checkout;
  /** Card orders: the reservation is released after this moment unless Mercado Pago paid. */
  cardExpiresAt?: string;
  /** Orders without payment method: the reservation is released after this moment. */
  pendingExpiresAt?: string;
  paidAt?: string;
  /** Card orders settled by Mercado Pago: the payment a refund goes back through (T125). */
  paymentId?: string;
  /** Refunded orders (T125): when, and how. */
  refundedAt?: string;
  refundedBy?: string;
  refund?: {
    method: "mercadopago" | "transfer";
    mpRefundId?: string;
    restocked: boolean;
    reason?: string;
  };
}
/** "pending" keeps the order reserved without a payment method (nothing to charge yet). */
export type PayWith = "transfer" | "card" | "pending";
export interface Metric {
  month: string;
  paidOrders: number;
  grossSalesMinor: number;
  unitsSold: number;
  currency: string;
}
/** GET /admin/withdrawal-requests (T109). */
export interface WithdrawalRequest {
  id: string;
  number: string;
  orderCode: string;
  contactType: "email" | "phone";
  /** Lower-case mail or E.164 phone. */
  contact: string;
  reason: string | null;
  createdAt: string;
}
/** A priced line of a quote or an order: priceMinor is the unit price charged; listPriceMinor
 * and unitPriceMinor come from an API with campaigns (T131). */
export type PricedLine = Line & {
  name: string;
  priceMinor: number;
  size: string;
  color: string;
  listPriceMinor?: number;
  unitPriceMinor?: number;
};
/** What moving an unpaid card order to transfer would leave it at (T132). */
export interface TransferSwitch {
  totalMinor: number;
  savingsMinor: number;
  percent: number;
  endsAt: string | null;
}
export interface Quote {
  items: (PricedLine & { transferPriceMinor?: number })[];
  subtotalMinor: number;
  /** T131: list minus charged over every line. */
  savingsMinor?: number;
  campaign?: AppliedCampaign | null;
  /** T132: what card and transfer pay; absent from an API before it (both pay totalMinor). */
  totals?: { card: MethodTotals; transfer: MethodTotals };
  /** null only when the quote was asked without a fulfillment choice. */
  shipping: ShippingQuote | null;
  totalMinor: number;
  currency: string;
}
const payWithDefault = (methods: PaymentMethods) =>
  defaultPayWith(transferOffered(methods), cardOffered(methods));

export type View = "shop" | "account" | "cart" | "orders" | "admin" | "payment";
@Injectable({ providedIn: "root" })
export class CommerceService {
  readonly config = inject(RUNTIME_CONFIG);
  readonly enabled = this.config.commerceEnabled;
  private readonly analytics = inject(AnalyticsService);
  private readonly injector = inject(Injector);
  // AWS mode (Cognito hosted UI + bearer token); null keeps the local cookie session.
  readonly cognito =
    this.config.auth === "cognito" && this.config.cognito
      ? new CognitoAuth(
          this.config.cognito,
          {
            fetch: safeFetch,
            storage: sessionStorage,
            crypto,
            now: Date.now,
            srp: () => import("./srp"),
          },
          location.origin,
        )
      : null;
  readonly view = signal<View>("shop");
  /** /envios/ (shipping policy) instead of the home sections; same document, no reload (T68). */
  readonly shippingPage = signal(isShippingPath(location.pathname));
  /**
   * The page came from 404.html (CloudFront serves it, with status 404, for unknown paths): it
   * carries noindex and shows "No encontramos esta página" until another section is opened (T88).
   */
  readonly notFound = signal(
    !!document.querySelector('meta[name="robots"][content="noindex"]'),
  );
  /**
   * Privacy, terms or returns page instead of the home sections, like /envios/ (T89). Only the
   * published ones: the draft in prod has no page, and its URL is the 404 (T99).
   */
  readonly legalPage = signal<LegalId | null>(legalIdFor(location.pathname, LEGAL_LINKS));
  /** /arrepentimiento/, the «Botón de arrepentimiento» form (T109); like /envios/. */
  readonly withdrawalPage = signal(isWithdrawalPath(location.pathname));
  /** Order code and mail when it was opened from «Mis pedidos»; null from the footer. */
  readonly withdrawalPrefill = signal<WithdrawalPrefill | null>(null);
  /**
   * The view /envios/ or a legal page was opened from ("¿Cómo funcionan los envíos?" or the
   * terms in the checkout); null from the shop.
   */
  readonly shippingFrom = signal<View | null>(null);
  /** GET /shipping-options for the policy page and the product line; null until it answers. */
  private readonly publicShipping = signal<ShippingOptions | null>(null);
  private publicShippingAsked = false;
  readonly policy = computed(() =>
    shippingPolicy(this.shippingOptions() ?? this.publicShipping()),
  );
  readonly user = signal<User | null>(null);
  /** GET /profile (T71): the buyer's saved celular (E.164) that the checkout starts with. */
  readonly profile = signal<Profile | null>(null);
  readonly products = signal<Product[] | null>(null);
  /** The campaign discount running now, from GET /products (T131); null without one. */
  readonly campaign = signal<PublicCampaign | null>(null);
  readonly cart = signal<Line[]>([]);
  readonly orders = signal<Order[]>([]);
  readonly adminProducts = signal<Product[]>([]);
  readonly adminOrders = signal<Order[]>([]);
  readonly pendingTransfers = signal<Order[]>([]);
  /** Search of "Transferencias por confirmar" (T70): what was searched and what the API found. */
  readonly transferSearch = signal<{ query: string; items: Order[] } | null>(
    null,
  );
  readonly settings = signal<Settings | null>(null);
  /** The API refused /admin/* with MFA_REQUIRED: the panel shows only the TOTP enrollment. */
  readonly mfaRequired = signal(false);
  /** Enrollment in progress: secret and otpauth URL for the authenticator app (memory only). */
  readonly totp = signal<{ secret: string; url: string } | null>(null);
  /** GET /admin/settings/history read so far, newest first, and the cursor for older ones. */
  readonly history = signal<SettingsHistoryEntry[]>([]);
  readonly historyCursor = signal<string | undefined>(undefined);
  /** Bank details changed in the last 7 days: when and by whom. */
  readonly bankAlert = computed(() => bankChange(this.history(), Date.now()));
  readonly paymentMethods = signal<PaymentMethods | null>(null);
  readonly payWith = signal<PayWith>("pending");
  readonly transferEnabled = computed(() =>
    transferOffered(this.paymentMethods()),
  );
  readonly cardEnabled = computed(() => cardOffered(this.paymentMethods()));
  /** Order the buyer came back to from Mercado Pago, as GET /orders/{id} reports it. */
  readonly paymentReturn = signal<{
    orderId: string;
    order: Order | null;
    checking: boolean;
  } | null>(null);
  readonly paymentState = computed(() => {
    const order = this.paymentReturn()?.order;
    return order ? paymentState(order) : null;
  });
  readonly shippingOptions = signal<ShippingOptions | null>(null);
  /** Pickup or a delivery zone; the API prices it in the quote. */
  readonly shipTo = signal<Fulfillment | null>(null);
  /**
   * Checkout "Entrega" (T68): Envío or Retiro first, then one select of places. A place is a
   * zone, or half of the catch-all coordinate zone, so its key is kept apart from the zoneId.
   */
  readonly destinations = computed(() => destinations(this.shippingOptions()));
  private readonly place = signal("");
  /** "Envío" pressed while the quote is still for pickup (no place chosen yet). */
  private readonly wantsDelivery = signal(false);
  readonly delivering = computed(() => {
    const options = this.shippingOptions();
    if (!options) return false;
    return (
      !options.pickup.enabled ||
      this.shipTo()?.method === "delivery" ||
      this.wantsDelivery()
    );
  });
  readonly destination = computed(() => {
    const to = this.shipTo();
    if (to?.method !== "delivery") return null;
    const all = this.destinations().filter((d) => d.zoneId === to.zoneId);
    return all.find((d) => d.key === this.place()) ?? all[0] ?? null;
  });
  readonly metrics = signal<Metric[]>([]);
  /** What "Pedidos pagados" counts, one row per order (T76); null when the API does not list them. */
  readonly paidOrders = signal<Order[] | null>(null);
  /** "Pedidos devueltos" of the Resumen (T125), newest refund first; null from an older API. */
  readonly refundedOrders = signal<Order[] | null>(null);
  private readonly paidCursor = signal<string | undefined>(undefined);
  readonly morePaid = computed(() => !!this.paidCursor());
  /** «Botón de arrepentimiento» requests for the Resumen (T109); null when the API has no list. */
  readonly withdrawalRequests = signal<WithdrawalRequest[] | null>(null);
  readonly quote = signal<Quote | null>(null);
  readonly completed = signal<Order | null>(null);
  /** Card order created, its tab on the way to Mercado Pago: only "Te llevamos…" shows (T72c). */
  readonly leaving = signal<Order | null>(null);
  readonly error = signal("");
  /** API code of the last error, for errors that offer a way out (TOO_MANY_OPEN_ORDERS). */
  readonly errorCode = signal("");
  /** The token cannot enroll TOTP (session older than the scope, or revoked): log in again. */
  readonly needsRelogin = computed(
    () => this.errorCode() === "NotAuthorizedException",
  );
  /** The error is a reservation limit the buyer gets past from "Mis pedidos". */
  readonly ordersLink = computed(
    () => !!this.error() && ORDERS_LINK_CODES.includes(this.errorCode()),
  );
  readonly notice = signal("");
  /** Why the way back from the hosted UI failed; the account card shows it once (T77). */
  private loginError = "";
  takeLoginError() {
    const message = this.loginError;
    this.loginError = "";
    return message;
  }
  /** The action that failed for lack of connection or a down API: "Reintentar" runs it again. */
  private readonly retryFn = signal<(() => Promise<void>) | null>(null);
  readonly canRetry = computed(() => !!this.error() && !!this.retryFn());
  /**
   * The API did not answer the product list: the catalog falls back to the static one (prices
   * and WhatsApp, no cart) until a retry loads it.
   */
  readonly offline = signal(false);
  /** Stock, cart and checkout are on: commerce enabled and the API answering. */
  readonly selling = computed(() => this.enabled && !this.offline());
  readonly busy = signal(false);
  readonly ready = signal(false);
  readonly cartCount = computed(() => unitCount(this.cart()));
  readonly cartRows = computed(() =>
    this.cart().map((l) => ({
      ...l,
      product: this.products()?.find((p) => p.sku === l.sku),
    })),
  );
  readonly subtotal = computed(() =>
    estimateMinor(this.cart(), this.products()),
  );
  private readonly base = this.config.apiBaseUrl
    .replace(
      "localhost",
      location.hostname === "127.0.0.1" ? "127.0.0.1" : "localhost",
    )
    .replace(/\/$/, "");
  private async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    headers: Record<string, string> = {},
    retried = false,
  ): Promise<T> {
    const token = isPublicRead(path, method)
      ? ""
      : await this.cognito?.getAccessToken();
    const response = await safeFetch(this.base + path, {
      method,
      credentials: this.cognito ? "omit" : "include",
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 401 && token && !retried) {
      // Expired or revoked access token: renew once and repeat (same Idempotency-Key).
      if (await this.cognito!.refresh())
        return this.request(path, method, body, headers, true);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401) {
        this.cognito?.clear();
        this.user.set(null);
        this.profile.set(null);
        this.clearAdmin();
      }
      const code = data.error?.code;
      // Second factor missing (or turned off meanwhile): hide the panel until it is enrolled.
      if (response.status === 403 && code === MFA_REQUIRED) {
        this.clearAdmin();
        this.mfaRequired.set(true);
      }
      const failure = responseFailure(response.status, data);
      if (retryable(failure.status, failure.code))
        devLog(method, path, response.status, data);
      throw apiError(
        code === MFA_CHECK_UNAVAILABLE
          ? { ...failure, message: MFA_UNAVAILABLE_MESSAGE }
          : failure,
      );
    }
    return data;
  }
  /** Everything the panel loaded; nothing of it survives a lost session or a missing factor. */
  private clearAdmin() {
    this.orders.set([]);
    this.adminOrders.set([]);
    this.adminProducts.set([]);
    this.metrics.set([]);
    this.paidOrders.set(null);
    this.refundedOrders.set(null);
    this.paidCursor.set(undefined);
    this.withdrawalRequests.set(null);
    this.pendingTransfers.set([]);
    this.transferSearch.set(null);
    this.settings.set(null);
    this.history.set([]);
    this.historyCursor.set(undefined);
  }
  private readonly enrollment = new TotpEnrollment(safeFetch, decodeJwt);
  private readonly transfers = new TransferApi((path, method, body) =>
    this.request(path, method, body),
  );
  /** The API with the session, for panel tabs in their own chunk (Usuarios, T106). */
  readonly api: ApiRequest = (path, method, body, headers) =>
    this.request(path, method, body, headers);
  private readonly cards = new CardApi(
    (path, method, body, headers) => this.request(path, method, body, headers),
    sessionStorage,
    () => crypto.randomUUID(),
  );
  private readonly attempts = new CheckoutAttempts(sessionStorage, () =>
    crypto.randomUUID(),
  );
  /** Every page of a list; `page` sees each one (GET /products also says the campaign, T131). */
  private async pages<T>(
    path: string,
    page?: (p: { campaign?: PublicCampaign | null }) => void,
  ): Promise<T[]> {
    const rows: T[] = [];
    let cursor: string | undefined;
    do {
      const p: {
        items: T[];
        nextCursor?: string;
        campaign?: PublicCampaign | null;
      } = await this.request(
        path + (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      );
      page?.(p);
      rows.push(...p.items);
      cursor = p.nextCursor;
    } while (cursor);
    return rows;
  }
  private running: Promise<void> = Promise.resolve();
  /** One action at a time: a second click while one is in flight is ignored. */
  async run(fn: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    this.errorCode.set("");
    this.notice.set("");
    this.retryFn.set(null);
    this.running = (async () => {
      try {
        await fn();
      } catch (e) {
        // ApiError already logged its detail where it was built.
        if (!(e instanceof ApiError)) devLog(e);
        this.error.set(shownMessage(e));
        if (e instanceof ApiError && retryable(e.status, e.code))
          this.retryFn.set(fn);
        this.errorCode.set(
          (e instanceof ApiError && e.code) ||
            (e instanceof EnrollmentError && e.type) ||
            "",
        );
      } finally {
        this.busy.set(false);
      }
    })();
    await this.running;
  }
  /** "Reintentar": the failed action again (a checkout keeps its Idempotency-Key). */
  retry() {
    const fn = this.retryFn();
    if (fn) void this.run(fn);
  }
  /**
   * The data a view needs is never dropped like a repeated click: "Mis pedidos" or the panel
   * opened while the session or a checkout is still loading waits for it, then loads (T54).
   */
  private async load(fn: () => Promise<void>) {
    while (this.busy()) await this.running;
    await this.run(fn);
  }
  constructor() {
    // "Atrás" from Mercado Pago can restore this page as it was left (bfcache): show the
    // receipt with its button instead of "Te llevamos a Mercado Pago…" forever.
    addEventListener("pageshow", (event) => {
      const order = this.leaving();
      if (event.persisted && order) this.stay(order);
    });
    // Back and forward between /envios/, the legal pages and the page they were opened from.
    addEventListener("popstate", () => {
      const shipping = isShippingPath(location.pathname);
      const legal = legalIdFor(location.pathname, LEGAL_LINKS);
      const withdrawal = isWithdrawalPath(location.pathname);
      if (
        shipping === this.shippingPage() &&
        legal === this.legalPage() &&
        withdrawal === this.withdrawalPage()
      )
        return;
      this.shippingPage.set(shipping);
      this.legalPage.set(legal);
      this.withdrawalPage.set(withdrawal);
      if (shipping || legal || withdrawal) return;
      const from = this.shippingFrom();
      if (from) this.view.set(from);
      this.shippingFrom.set(null);
    });
  }
  async initialize() {
    if (!this.enabled) return;
    await this.run(async () => {
      if (this.cognito) {
        const url = new URL(location.href);
        if (this.cognito.isCallback(url)) {
          // Remove code/state from the history before anything can fail or log it.
          history.replaceState(history.state, "", url.pathname + url.hash);
          await this.reloadProducts();
          let user: User;
          try {
            user = await this.cognito.handleCallback(url);
          } catch (e) {
            // A failed or cancelled login (Google) ends on the account card, with the message
            // inside it next to the buttons to retry (a floating notice would cover them on a
            // phone), and the guest cart still there.
            devLog(e);
            this.cart.set(this.readGuest());
            // Without the forms (no issuer) the card has no message of its own.
            if (this.cognito.forms) this.loginError = shownMessage(e);
            else this.error.set(shownMessage(e));
            this.view.set("account");
            return;
          }
          await this.signedIn(user);
          return;
        }
        this.noteReturn(url);
        // The public catalog first, without a token: with the API down nothing below runs and
        // "Reintentar" repeats it all, with this tab's session still kept.
        await this.reloadProducts();
        // A reload or the way back from Mercado Pago: this tab's refresh token renews the
        // session without the password (T61b).
        const restored = await this.cognito.restore();
        if (restored === "expired") {
          this.view.set("account");
          this.notice.set(SESSION_EXPIRED);
          this.cart.set(this.readGuest());
        } else if (restored) await this.signedIn(restored, { restored: true });
        else this.cart.set(this.readGuest());
        return;
      }
      this.noteReturn(new URL(location.href));
      await this.reloadProducts();
      const r = await this.request<{ user: User | null }>("/auth/me");
      this.user.set(r.user);
      if (r.user && !r.user.admin) void this.loadProfile();
      if (r.user)
        this.cart.set((await this.request<{ items: Line[] }>("/cart")).items);
      else this.cart.set(this.readGuest());
    });
    this.ready.set(true);
    this.resumeReturn();
  }
  /**
   * Back from Mercado Pago: remember the order (the Cognito login leaves the page) and drop
   * the provider's query params, which are never trusted.
   */
  private noteReturn(url: URL) {
    const orderId = paymentReturn(url);
    if (!orderId) return;
    sessionStorage.setItem("piuma-payment-return", orderId);
    history.replaceState(history.state, "", "/");
  }
  private resumeReturn() {
    const orderId = sessionStorage.getItem("piuma-payment-return");
    if (!orderId) return;
    this.paymentReturn.set({ orderId, order: null, checking: false });
    this.view.set("payment");
    this.toTop();
    if (this.user()) {
      sessionStorage.removeItem("piuma-payment-return");
      void this.followPayment();
    }
  }
  /** Polls the order until the webhook settles it (or ~30 s pass); never decides by itself. */
  async followPayment() {
    const current = this.paymentReturn();
    if (!current || current.checking) return;
    const set = (patch: Partial<NonNullable<typeof current>>) =>
      this.paymentReturn.update((p) => p && { ...p, ...patch });
    set({ checking: true });
    // A rejected card can continue by transfer when the shop offers it.
    if (!this.paymentMethods())
      this.transfers.paymentMethods().then(
        (m) => this.paymentMethods.set(m),
        () => {},
      );
    try {
      const order = await pollOrder(
        () => this.cards.order<Order>(current.orderId),
        { onUpdate: (order) => set({ order }) },
      );
      // What the API says after the polls (the webhook settled it, or not yet), never the URL.
      this.analytics.event("payment_return", {
        state: paymentState(order),
      });
      if (paymentState(order) === "paid")
        this.analytics.event("payment_approved", { payment_method: "card" });
    } catch (e) {
      if (!(e instanceof ApiError)) devLog(e);
      this.error.set(
        e instanceof ApiError && e.status === 404
          ? "No encontramos ese pedido en tu cuenta."
          : "No pudimos consultar el estado del pago. Probá actualizar en unos segundos.",
      );
      if (e instanceof ApiError && retryable(e.status, e.code))
        this.retryFn.set(() => this.followPayment());
    } finally {
      set({ checking: false });
    }
  }
  /** Leaves for Mercado Pago's hosted checkout of this order (same preference every time). */
  private async goToCheckout(order: Order) {
    const url = checkoutUrl(
      await this.cards.checkout(order.id),
      this.config.apiBaseUrl,
    );
    if (!url) throw new Error("No pudimos abrir el pago. Probá de nuevo.");
    this.analytics.event("mercadopago_opened");
    location.assign(url);
  }
  async payWithCard(order: Order) {
    await this.run(() => this.goToCheckout(order));
  }
  /** Card rejected: the same order and reservation continue by bank transfer. */
  async switchToTransfer(order: Order) {
    let stale = false;
    await this.run(async () => {
      let updated: Order;
      try {
        // The transfer total on screen (T132), when the API announced one: if it changed (the
        // campaign ended), nothing moves and the order is shown again with what it costs now.
        updated = await this.cards.switchToTransfer<Order>(
          order.id,
          order.transferSwitch?.totalMinor,
        );
      } catch (e) {
        // Paid or cancelled meanwhile, or transfer switched off: show what the API has now.
        stale = e instanceof ApiError && e.status === 409;
        if (e instanceof ApiError && e.code === PRICE_CHANGED)
          throw new ApiError(PRICES_CHANGED_MESSAGE, e.status, e.code);
        throw e;
      }
      this.paymentReturn.set(null);
      this.completed.set(updated);
      this.view.set("cart");
      this.toTop();
    });
    if (stale) {
      this.paymentMethods.set(null);
      void this.followPayment();
    }
  }
  /**
   * Cognito mode: the shop's own forms (T61), or the hosted UI for Google and for a config
   * without the issuer. A session that cannot do what was asked (needsRelogin) ends first.
   */
  async redirectToLogin(options: { signup?: boolean; provider?: string } = {}) {
    if (!this.cognito) return;
    if (this.cognito.forms && !options.provider) {
      if (this.user()) await this.logout();
      this.open("account");
      return;
    }
    await this.run(async () => {
      location.assign(await this.cognito!.authorizeUrl(options));
    });
  }
  async reloadProducts() {
    try {
      // Every page says the campaign in force (T131); the last one read is the freshest.
      let campaign: PublicCampaign | null = null;
      this.products.set(
        await this.pages<Product>("/products", (p) => {
          campaign = p.campaign ?? null;
        }),
      );
      this.campaign.set(campaign);
      this.offline.set(false);
    } catch (e) {
      this.offline.set(e instanceof ApiError && retryable(e.status, e.code));
      this.products.set([]);
      this.campaign.set(null);
      throw e;
    }
  }
  private readGuest(): Line[] {
    return guestCart(localStorage.getItem("piuma-cart"));
  }
  section(fragment: string) {
    // Con <base href="/">, "#seccion" apunta a "/#seccion": desde una URL del catálogo eso
    // recargaría la página. Volver antes a "/" lo deja en un salto dentro del mismo documento.
    if (location.pathname !== "/")
      history.replaceState(history.state, "", "/" + location.search);
    this.shippingPage.set(false);
    this.legalPage.set(null);
    this.withdrawalPage.set(false);
    this.notFound.set(false);
    this.view.set("shop");
    requestAnimationFrame(() =>
      document.getElementById(fragment)?.scrollIntoView({ behavior: "smooth" }),
    );
  }
  open(view: View) {
    if (view === "orders" && this.user()?.admin) view = "admin";
    if (this.shippingPage() || this.legalPage() || this.withdrawalPage()) {
      history.replaceState(history.state, "", "/" + location.search);
      this.shippingPage.set(false);
      this.legalPage.set(null);
      this.withdrawalPage.set(false);
    }
    this.view.set(view);
    this.notFound.set(false);
    this.error.set("");
    this.notice.set("");
    this.toTop();
    if (view === "orders" && this.user())
      void this.load(async () =>
        this.orders.set(await this.pages<Order>("/orders")),
      );
    if (view === "admin" && this.user()?.admin)
      void this.load(() => this.loadAdmin());
  }
  /**
   * Docker (cookie) mode: local account. Errors are thrown, not shown in the banner, so the
   * account form shows them next to its fields (T61).
   */
  async login(
    input: { email: string; password: string; name?: string },
    register = false,
  ) {
    const r = await this.request<{ user: User }>(
      register ? "/auth/register" : "/auth/login",
      "POST",
      input,
    );
    await this.enter(r.user);
  }
  /** A session started by the account forms (either mode): cart, panel and pending payment. */
  async enter(user: User) {
    await this.load(() => this.signedIn(user));
  }
  // Shared by both modes: keeps the server cart and merges the guest one into it. A restored
  // session (reload) stays on the page the buyer was looking at.
  private async signedIn(user: User, options: { restored?: boolean } = {}) {
    this.user.set(user);
    if (!user.admin) void this.loadProfile();
    const remote = (await this.request<{ items: Line[] }>("/cart")).items;
    const merged = mergeGuest(remote, this.readGuest());
    if (!merged) {
      this.cart.set(remote);
      this.notice.set(
        "Ingresaste. Tu carrito anterior tiene prioridad; revisá los productos antes de agregar otros.",
      );
    } else {
      await this.saveCart(merged);
      localStorage.removeItem("piuma-cart");
    }
    if (options.restored) return;
    this.view.set(user.admin ? "admin" : "cart");
    if (user.admin) await this.loadAdmin();
    if (sessionStorage.getItem("piuma-payment-return")) this.resumeReturn();
  }
  /** Only fills the checkout: without it the buyer types the number, nothing else changes. */
  private async loadProfile() {
    try {
      this.profile.set(await this.request<Profile>("/profile"));
    } catch (e) {
      devLog("Perfil", e);
    }
  }
  /** "Tu celular" of the account (T71): PUT /profile with the E.164 number. */
  async savePhone(phone: string) {
    await this.run(async () => {
      this.profile.set(
        await this.request<Profile>("/profile", "PUT", { phone }),
      );
      this.notice.set("Guardamos tu celular para tus próximas compras.");
    });
  }
  async logout() {
    await this.run(async () => {
      // Checkout attempt, switch keys, payment return and OAuth attempt (FE-06).
      clearSession(sessionStorage);
      if (this.cognito) {
        // The hosted UI (Google) also ends its own cookie; the shop's forms have none (T61).
        const url = await this.cognito.logout();
        if (url) location.assign(url);
      } else await this.request("/auth/logout", "POST", {});
      this.forget();
      this.view.set("shop");
    });
  }
  /** Drops what the signed-in user saw; the caller picks the view. */
  private forget() {
    this.user.set(null);
    this.profile.set(null);
    this.cart.set([]);
    this.clearAdmin();
    this.mfaRequired.set(false);
    this.totp.set(null);
    this.paymentMethods.set(null);
    this.completed.set(null);
    this.leaving.set(null);
    this.paymentReturn.set(null);
    this.quote.set(null);
  }
  private async saveCart(items: Line[]) {
    if (this.user()) await this.request("/cart", "PUT", { items });
    else localStorage.setItem("piuma-cart", JSON.stringify(items));
    this.cart.set(items);
    this.quote.set(null);
    this.completed.set(null);
    this.leaving.set(null);
    this.attempts.end();
  }
  async add(sku: string) {
    await this.run(async () => {
      await this.saveCart(addUnit(this.cart(), this.products(), sku));
      this.notice.set("Producto agregado al carrito");
      this.analytics.event("add_to_cart", { sku });
    });
  }
  async quantity(sku: string, value: number) {
    await this.run(async () => {
      await this.saveCart(setQuantity(this.cart(), sku, value));
    });
  }
  /** The buyer picks how to pay in the checkout's payment step. */
  choosePayment(method: "card" | "transfer") {
    if (this.payWith() === method) return;
    this.payWith.set(method);
    this.analytics.event("payment_method_selected", { payment_method: method });
  }
  async review() {
    await this.run(async () => {
      const problem = orderLimitProblem(this.cart());
      if (problem) throw new Error(problem);
      await this.reloadProducts();
      const [options, methods] = await Promise.all([
        this.loadShippingOptions(),
        this.transfers.paymentMethods(),
      ]);
      this.paymentMethods.set(methods);
      this.payWith.set(payWithDefault(methods));
      this.quote.set(await this.priceChoice(options));
      this.analytics.event("checkout_started", { items: this.cartCount() });
    });
  }
  /** Pickup or another zone: the API prices it again; the browser never adds shipping. */
  async chooseShipping(choice: Fulfillment) {
    await this.run(async () => {
      this.shipTo.set(choice);
      try {
        this.quote.set(
          await this.request<Quote>(
            "/cart/quote",
            "POST",
            quoteBody(this.cart(), choice),
          ),
        );
      } catch (e) {
        // Never leave a price on screen that does not match the choice.
        this.quote.set(null);
        await this.shippingChanged(e);
        throw e;
      }
    });
  }
  chooseDelivery(delivery: boolean) {
    this.wantsDelivery.set(delivery);
    if (!delivery && this.shipTo()?.method !== "pickup")
      void this.chooseShipping({ method: "pickup" });
  }
  /** A place from the select; the zone is priced again only when it changes. */
  chooseDestination(key: string) {
    const to = this.destinations().find((d) => d.key === key);
    if (!to) return;
    this.place.set(key);
    const choice = { method: "delivery" as const, zoneId: to.zoneId };
    if (!sameChoice(this.shipTo(), choice)) void this.chooseShipping(choice);
  }
  private async loadShippingOptions() {
    const options = await this.request<ShippingOptions>("/shipping-options");
    this.shippingOptions.set(options);
    this.shipTo.set(defaultChoice(options, this.shipTo()));
    return options;
  }
  private priceChoice(options: ShippingOptions) {
    return this.request<Quote>(
      "/cart/quote",
      "POST",
      quoteBody(this.cart(), defaultChoice(options, this.shipTo())),
    );
  }
  /** Zone or method withdrawn meanwhile: reload the options and price the new default. */
  private async shippingChanged(e: unknown) {
    if (
      !(e instanceof ApiError) ||
      (e.code !== "FULFILLMENT_UNAVAILABLE" &&
        e.code !== "SHIPPING_ZONE_UNAVAILABLE")
    )
      return;
    this.quote.set(null);
    this.quote.set(await this.priceChoice(await this.loadShippingOptions()));
    throw new Error(SHIPPING_CHANGED);
  }
  /** The order's total is not the one on screen (T131): catalog and quote again, then say so. */
  private async pricesChanged(e: unknown) {
    if (!(e instanceof ApiError) || e.code !== PRICE_CHANGED) return;
    this.quote.set(null);
    await this.reloadProducts();
    this.quote.set(
      await this.priceChoice(
        this.shippingOptions() ?? (await this.loadShippingOptions()),
      ),
    );
    throw new ApiError(PRICES_CHANGED_MESSAGE, e.status, e.code);
  }
  async checkout(phone: string, address: Address) {
    await this.run(async () => {
      if (!this.user())
        throw new Error("Ingresá a tu cuenta para crear el pedido");
      if (!this.quote())
        throw new Error("Revisá el pedido antes de confirmarlo");
      const shipTo = this.shipTo();
      if (!shipTo) throw new Error("Elegí retiro o adónde te lo llevamos");
      // Same check as the API (409 ADDRESS_ZONE_MISMATCH), before reserving anything.
      const mismatch =
        shipTo.method === "delivery" &&
        addressMismatch(this.shippingOptions(), shipTo.zoneId, address);
      if (mismatch) throw new Error(mismatch);
      const paymentMethod = paymentMethodFor(
        this.payWith(),
        this.transferEnabled(),
        this.cardEnabled(),
      );
      const payload = {
        items: this.cart(),
        // The total on screen for the payment method sent (T131, T132): if the API's is another
        // (a campaign ended or started, a price changed), it answers 409 PRICE_CHANGED without
        // reserving and we price again. Only to an API that knows it (its quotes say
        // savingsMinor): an older one refuses it.
        ...(this.quote()!.savingsMinor !== undefined
          ? {
              expectedTotalMinor: methodTotals(this.quote()!, paymentMethod)
                .totalMinor,
            }
          : {}),
        paymentMethod,
        ...orderFulfillment(shipTo, address),
        contact: {
          name: contactName(this.user()!.name),
          email: this.user()!.email, phone },
      };
      const key = await this.attempts.key(
        JSON.stringify([this.user()!.id, payload]),
      );
      let order: Order;
      try {
        order = await this.request<Order>("/orders", "POST", payload, {
          "Idempotency-Key": key,
        });
      } catch (e) {
        // Transfer or card switched off (or on) meanwhile: refresh the options so the buyer can choose again.
        if (
          e instanceof ApiError &&
          (e.code === "TRANSFER_UNAVAILABLE" ||
            e.code === "CARD_PROVIDER_NOT_CONFIGURED" ||
            e.code === PAYMENT_METHOD_REQUIRED)
        ) {
          const methods = await this.transfers.paymentMethods();
          this.paymentMethods.set(methods);
          this.payWith.set(payWithDefault(methods));
        }
        await this.shippingChanged(e);
        await this.pricesChanged(e);
        // Reservation limits reserve nothing: say how to continue (pay, wait or buy fewer).
        const limit =
          e instanceof ApiError && checkoutLimitMessage(e.code, e.message);
        if (limit) throw new ApiError(limit, e.status, e.code);
        throw e;
      }
      // Created: a later purchase of the same cart is a new order, never a replay of this one.
      this.attempts.end();
      this.analytics.event("order_created", {
        payment_method: order.paymentMethod,
        fulfillment: shipTo.method,
        items: payload.items.reduce((n, l) => n + l.quantity, 0),
      });
      // A card order goes straight to Mercado Pago from the button the buyer pressed: no
      // receipt asking to pay shows in between (it showed, then the tab left by itself).
      const card =
        order.paymentMethod === "card" && order.status === "pending_payment";
      if (card) this.leaving.set(order);
      else this.completed.set(order);
      this.toTop();
      this.quote.set(null);
      this.cart.set([]);
      try {
        await this.request("/cart", "PUT", { items: [] });
      } catch {
        this.notice.set(
          "Pedido creado. No se pudo vaciar el carrito guardado; revisalo antes de otra compra.",
        );
      }
      // The next checkout starts with this number; a failure only means typing it again.
      if (phone !== this.profile()?.phone)
        try {
          this.profile.set(
            await this.request<Profile>("/profile", "PUT", { phone }),
          );
        } catch (e) {
          devLog("Perfil", e);
        }
      await this.reloadProducts();
      // The order (and its reservation) exists: from here on only its own checkout is paid.
      if (card)
        try {
          await this.goToCheckout(order);
        } catch (e) {
          // No checkout to go to: the receipt waits for "Pagar con Mercado Pago", never redirects.
          // Its button is the retry; "Reintentar" would run this whole checkout again.
          if (!(e instanceof ApiError)) devLog(e);
          this.stay(order);
          this.error.set(shownMessage(e));
        }
    });
  }
  /** Back on the shop before Mercado Pago opened (or from it, restored by the browser). */
  private stay(order: Order) {
    this.leaving.set(null);
    this.completed.set(order);
    this.toTop();
  }
  /** Top of the new screen, its title focused once it rendered. */
  toTop() {
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
    afterNextRender(focusTitle, { injector: this.injector });
  }
  async payment(order: Order) {
    if (order.paymentMethod === "card") return this.payWithCard(order);
    await this.run(async () => {
      await this.request(
        "/orders/" + encodeURIComponent(order.id) + "/payment",
        "POST",
        {},
      );
    });
  }
  /**
   * The buyer cancels an own unpaid order: the API releases its stock and its place in the
   * open-order limits. The list shows what the API answers; refusals reload it.
   */
  async cancelOwn(order: Order) {
    await this.run(async () => {
      let updated: Order;
      try {
        updated = await this.request<Order>(
          "/orders/" + encodeURIComponent(order.id) + "/cancel",
          "POST",
          {},
        );
      } catch (e) {
        const message = e instanceof ApiError && cancelErrorMessage(e.code);
        if (!message) throw e;
        // Paid or settled meanwhile: show the order as the API has it now.
        this.orders.set(await this.pages<Order>("/orders"));
        throw new ApiError(message, e.status, e.code);
      }
      this.orders.update((rows) =>
        rows.map((o) => (o.id === updated.id ? updated : o)),
      );
      await this.reloadProducts();
      this.notice.set(ORDER_CANCELLED);
    });
  }
  /** Loads the panel; without a second factor it only leaves the enrollment on screen. */
  async loadAdmin() {
    try {
      const [p, m, paid, t, s, w, refunded] = await Promise.all([
        this.pages<Product>("/admin/products"),
        this.pages<Metric>("/admin/metrics"),
        this.loadPaidOrders(),
        this.transfers.pending<Order>(),
        this.transfers.settings(),
        this.loadWithdrawals(),
        this.loadRefunded(),
        this.loadHistory(),
      ]);
      this.mfaRequired.set(false);
      this.adminProducts.set(p);
      this.metrics.set(m);
      this.setPaid(paid);
      this.refundedOrders.set(refunded);
      this.withdrawalRequests.set(w);
      this.pendingTransfers.set(t);
      this.settings.set(s);
    } catch (e) {
      if (e instanceof ApiError && e.code === MFA_REQUIRED) return;
      throw e;
    }
  }
  /** Newest page of paid orders for the Resumen; null from an API without status=paid
   * (deployed before T76). */
  private async loadPaidOrders(cursor?: string, status = "paid") {
    try {
      return await this.request<{ items: Order[]; nextCursor?: string }>(
        "/admin/orders?status=" +
          status +
          (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
      );
    } catch (e) {
      if (e instanceof ApiError && e.code === "INVALID_STATUS_FILTER")
        return null;
      throw e;
    }
  }
  /** Latest refunded orders (one page of 50); null from an API without status=refunded (T125). */
  private async loadRefunded() {
    const page = await this.loadPaidOrders(undefined, "refunded");
    return page && page.items;
  }
  /**
   * "Devolver" of a paid order (T125): the whole order, through Mercado Pago for a card or only
   * recorded for a transfer. `key` is the Idempotency-Key of this confirmation (the same on a
   * retry). True once the API refunded it; then the panel reloads (figures, lists, stock).
   */
  async refundOrder(
    order: Order,
    body: { restock: boolean; reason?: string },
    key: string,
  ) {
    let done = false;
    await this.run(async () => {
      await this.request(
        "/admin/orders/" + encodeURIComponent(order.id) + "/refund",
        "POST",
        body,
        { "Idempotency-Key": key },
      );
      done = true;
      await this.loadAdmin();
      await this.reloadProducts();
      this.notice.set("Pedido " + orderCode(order) + " devuelto");
    });
    return done;
  }
  /** All «Botón de arrepentimiento» requests, newest first; null from an API deployed before T109. */
  private async loadWithdrawals(): Promise<WithdrawalRequest[] | null> {
    try {
      return await this.pages<WithdrawalRequest>("/admin/withdrawal-requests");
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }
  private setPaid(page: { items: Order[]; nextCursor?: string } | null) {
    this.paidOrders.set(page && page.items);
    this.paidCursor.set(page?.nextCursor);
  }
  /** "Ver más pedidos pagados": the next page, after the ones on screen. */
  async loadMorePaid() {
    await this.run(async () => {
      const cursor = this.paidCursor();
      if (!cursor) return;
      const page = await this.loadPaidOrders(cursor);
      if (!page) return;
      this.paidOrders.update((rows) => [...(rows ?? []), ...page.items]);
      this.paidCursor.set(page.nextCursor);
    });
  }
  /**
   * First page of the settings history, plus older ones while they could still hold a bank
   * details change of the alert window (the alert never depends on scrolling the list).
   */
  private async loadHistory() {
    const now = Date.now();
    const rows: SettingsHistoryEntry[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await this.historyPage(cursor);
      rows.push(...page.items);
      cursor = page.nextCursor;
    } while (++pages < ALERT_MAX_PAGES && needsOlder(rows, cursor, now));
    this.history.set(rows);
    this.historyCursor.set(cursor);
  }
  private historyPage(cursor?: string) {
    return this.request<SettingsHistoryPage>(
      "/admin/settings/history" +
        (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
    );
  }
  async moreHistory() {
    await this.run(async () => {
      const cursor = this.historyCursor();
      if (!cursor) return;
      const page = await this.historyPage(cursor);
      this.history.update((rows) => [...rows, ...page.items]);
      this.historyCursor.set(page.nextCursor);
    });
  }
  /** AWS: asks Cognito for a new TOTP secret and shows it as QR, link and text. */
  async startTotp() {
    await this.run(async () => {
      const user = this.user();
      if (!this.cognito || !user) return;
      const secret = await this.enrollment.associate(
        await this.cognito.getAccessToken(),
      );
      this.totp.set({ secret, url: otpauthUrl(user.email, secret) });
    });
  }
  /** Verifies the first code, makes TOTP the second factor and opens the panel. */
  async confirmTotp(input: string) {
    await this.run(async () => {
      if (!this.cognito || !this.totp()) return;
      const code = totpCode(input);
      if (!code) throw new Error("Escribí los 6 números que muestra la app.");
      await this.enrollment.verify(await this.cognito.getAccessToken(), code);
      // A session from before the second factor (another tab, someone with the password) keeps
      // renewing and could replace the authenticator: every one ends, this tab's too (T87-NV-MFA).
      await this.cognito.signOutEverywhere().catch(() => this.cognito!.logout());
      clearSession(sessionStorage);
      this.forget();
      this.view.set("account");
      this.notice.set(
        "Segundo factor activado. Ingresá de nuevo con tu contraseña y el código de la app.",
      );
    });
  }

  /** Searches pending transfers by phone (digits) or name; an empty box shows them all. */
  async searchTransfers(input: string) {
    if (!input.trim()) return this.clearTransferSearch();
    const search = transferSearch(input);
    // Enter while the panel still loads: search once it finishes instead of dropping it.
    await this.load(async () => {
      if (!search)
        throw new Error(
          "Escribí al menos 4 números del teléfono o 2 letras del nombre.",
        );
      this.transferSearch.set({
        query: input.trim(),
        items: await this.transfers.pending<Order>(search),
      });
    });
  }
  clearTransferSearch() {
    this.transferSearch.set(null);
  }
  /** After a confirmation or cancellation: the full list and the open search. */
  private async reloadTransfers() {
    const query = this.transferSearch()?.query;
    const search = query ? transferSearch(query) : null;
    const [all, found] = await Promise.all([
      this.transfers.pending<Order>(),
      search ? this.transfers.pending<Order>(search) : null,
    ]);
    this.pendingTransfers.set(all);
    if (query && found) this.transferSearch.set({ query, items: found });
  }
  async confirmTransfer(order: Order, bankReference: string) {
    await this.run(async () => {
      await this.transfers.confirm(order, bankReference);
      await this.reloadTransfers();
      const [metrics, paid] = await Promise.all([
        this.pages<Metric>("/admin/metrics"),
        this.loadPaidOrders(),
      ]);
      this.metrics.set(metrics);
      this.setPaid(paid);
      this.notice.set(
        "Acreditación confirmada. Pedido " + orderCode(order) + " pagado",
      );
    });
  }
  async cancelTransfer(order: Order, reason: string) {
    await this.run(async () => {
      await this.transfers.cancel(order, reason);
      await this.reloadTransfers();
      await this.reloadProducts();
      this.notice.set("Pedido cancelado y stock restituido");
    });
  }
  /**
   * Saves one section of Configuración on top of the stored settings (T62). A 409 from a change
   * to another section is retried once on the new copy, keeping what Piuma typed; when that same
   * section changed, the form shows the stored values and the section explains why. Returns the
   * message for the section, or "" when the failure went to the usual error notice.
   */
  async saveSettingsSection<K extends SectionId>(id: K, form: Forms[K]) {
    let result = { ok: false, message: "" };
    await this.run(async () => {
      let base = this.settings();
      if (!base) return;
      const { SECTION_CONFLICT, SECTION_SAVED, applySection, sameForm, sectionForm } =
        await import("./settings-form");
      for (let attempt = 0; ; attempt++) {
        const next = applySection(id, form, base);
        let r: Awaited<ReturnType<TransferApi["saveSettings"]>>;
        try {
          r = await this.transfers.saveSettings({
            ...next,
            shipping: shippingInput(next.shipping),
          });
        } catch (e) {
          if (e instanceof ApiError && e.code === "VALIDATION_ERROR")
            throw new ApiError(
              "No pudimos guardar: revisá los datos de esta sección y probá de nuevo.",
              e.status,
              e.code,
            );
          throw e;
        }
        if (!r.conflict) {
          this.settings.set(r.settings);
          result = { ok: true, message: SECTION_SAVED[id] };
          // The campaign moves every price (T131): the panel's products and the shop's, now.
          if (id === "campaign") {
            this.adminProducts.set(await this.pages<Product>("/admin/products"));
            await this.reloadProducts();
          }
          break;
        }
        const fresh = r.settings;
        if (
          attempt === 0 &&
          sameForm(sectionForm(id, base), sectionForm(id, fresh))
        ) {
          base = fresh;
          continue;
        }
        this.settings.set(fresh);
        result = { ok: false, message: SECTION_CONFLICT };
        break;
      }
      // Saved already: a history that does not reload now stays as it was until the next visit.
      await this.loadHistory().catch(devLog);
    });
    return result;
  }
  async saveProduct(product: Product) {
    await this.run(async () => {
      // campaignPriceMinor (T131) is read-only: never sent back.
      const {
        sku,
        currency,
        version,
        campaignPriceMinor: _c,
        listPriceMinor: _l,
        ...fields
      } = product;
      await this.request("/admin/products/" + encodeURIComponent(sku), "PUT", {
        ...fields,
        expectedVersion: version,
      });
      await this.loadAdmin();
      await this.reloadProducts();
      this.notice.set("Producto guardado");
    });
  }
  async cancel(order: Order, reason: string) {
    await this.run(async () => {
      await this.request(
        "/admin/orders/" + encodeURIComponent(order.id) + "/cancel",
        "POST",
        { reason },
      );
      await this.loadAdmin();
      await this.reloadProducts();
      this.notice.set("Pedido cancelado y stock restituido");
    });
  }
  /**
   * "Envíos" links: /envios/ in the same document (a modified click opens it like any link).
   * From the checkout, the browser's back button returns to it with the cart as it was.
   */
  showShipping(event?: MouseEvent) {
    if (this.showPage(SHIPPING_PATH, event)) {
      this.legalPage.set(null);
      this.withdrawalPage.set(false);
      this.shippingPage.set(true);
    }
  }
  /** Privacy, terms and returns links (footer, checkout): same behaviour as "Envíos" (T89). */
  showLegal(id: LegalId, event?: MouseEvent) {
    if (this.showPage(legalInfo(id).path, event)) {
      this.shippingPage.set(false);
      this.withdrawalPage.set(false);
      this.legalPage.set(id);
    }
  }
  /**
   * «Botón de arrepentimiento» (footer, «Mis pedidos», cambios y devoluciones): /arrepentimiento/ in
   * the same document, with the order code and mail when it comes from an order.
   */
  showWithdrawal(event?: MouseEvent, prefill: WithdrawalPrefill | null = null) {
    if (this.showPage(WITHDRAWAL_PATH, event)) {
      this.shippingPage.set(false);
      this.legalPage.set(null);
      this.withdrawalPrefill.set(prefill);
      this.withdrawalPage.set(true);
    }
  }
  /** A public route of the API (T109: POST /withdrawal-requests), without the session. */
  publicFetch(path: string, init: RequestInit) {
    return safeFetch(this.base + path, { ...init, credentials: "omit" });
  }
  /** Pushes an info page's URL, remembering the view it was opened from; false on a modified click. */
  private showPage(path: string, event?: MouseEvent): boolean {
    const modified =
      event &&
      (event.button || event.metaKey || event.ctrlKey || event.shiftKey);
    if (modified) return false;
    event?.preventDefault();
    if (location.pathname.replace(/\/?$/, "/") !== path) {
      if (!this.shippingPage() && !this.legalPage() && !this.withdrawalPage())
        this.shippingFrom.set(this.view() === "shop" ? null : this.view());
      history.pushState(null, "", path + location.search);
    }
    this.notFound.set(false);
    this.view.set("shop");
    window.scrollTo({ top: 0 });
    return true;
  }
  /** Zones for the policy page and the product line, asked once (static policy meanwhile). */
  loadPolicy() {
    if (!this.enabled || this.publicShippingAsked || this.shippingOptions())
      return;
    this.publicShippingAsked = true;
    this.request<ShippingOptions>("/shipping-options").then(
      (options) => this.publicShipping.set(options),
      () => (this.publicShippingAsked = false),
    );
  }
  money(minor: number, currency = "UYU") {
    return new Intl.NumberFormat("es-UY", {
      style: "currency",
      currency,
    }).format(minor / 100);
  }
  status(order: Order) {
    return statusLabel(order);
  }
}
