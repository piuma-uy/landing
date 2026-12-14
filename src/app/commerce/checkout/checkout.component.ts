import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule, NgForm } from "@angular/forms";
import { CommerceService } from "../commerce.service";
import {
  CHECKOUT_STEPS,
  type CheckoutStep,
  deliveryLine,
  methodTotals,
  stepAfterReview,
  unitsLabel,
} from "../checkout";
import { type Address, addressMismatch, shippingCost } from "../shipping";
import { discountText, endsText, transferOnly } from "../campaign";
import { phoneDisplay } from "../transfer";
import { scrollBehavior } from "../screen";
import { PHOTO_SIZES, photoSrcset } from "../../core/photos";
import { LEGAL_LINKS } from "../../core/site-env";
import { DeliveryComponent } from "../delivery/delivery.component";
import { CartLinesComponent } from "../order-extras/order-extras";
import { PhoneFieldComponent } from "../phone-field/phone-field.component";

/** $bp-lg of src/styles/_variables.scss: two columns with the sticky summary. */
const DESKTOP = 1024;

/**
 * Checkout (T72): Tus datos · Entrega · Pago, one open at a time; a finished step folds into one
 * line with "Editar". The order summary folds at the top on the phone and is a sticky column on
 * desktop; the step's action sits in a bar fixed at the bottom of the phone. Lazy chunk: only
 * a cart with products needs it.
 */
@Component({
  selector: "app-checkout",
  standalone: true,
  imports: [
    FormsModule,
    DeliveryComponent,
    CartLinesComponent,
    PhoneFieldComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./checkout.component.html",
  styleUrl: "./checkout.component.scss",
})
export class CheckoutComponent {
  readonly photoSrcset = photoSrcset;
  readonly thumbSizes = PHOTO_SIZES.thumb;
  readonly shop = inject(CommerceService);
  /** "Al confirmar aceptás los términos…", only while the legal pages are published (T99). */
  readonly legalLinks = LEGAL_LINKS.length > 0;
  /** The checkout's address, kept by the page while the buyer visits /envios/. */
  readonly address = input.required<Address>();
  /** "Tu celular" in E.164 (T71); null while the field has no valid number. */
  readonly phone = model.required<string | null>();
  private readonly form = viewChild.required(NgForm);
  private readonly delivery = viewChild(DeliveryComponent);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  /** The step the buyer is on; a reviewed cart (back from /envios/) resumes at Entrega. */
  private readonly chosen = signal<CheckoutStep>(
    this.shop.quote() ? "entrega" : "datos",
  );
  /** Without a session or a quote only "Tus datos" is open; Pago needs a place to deliver. */
  readonly step = computed<CheckoutStep>(() => {
    if (!this.shop.user() || !this.shop.quote()) return "datos";
    const step = this.chosen();
    return step === "pago" && this.shop.delivering() && !this.shop.destination()
      ? "entrega"
      : step;
  });
  /** Phone: unfolded while the cart is being looked at, folded once it is reviewed. */
  readonly summaryOpen = linkedSignal(() => !this.shop.quote());
  readonly units = computed(() => unitsLabel(this.shop.cartCount()));
  /**
   * What the chosen payment method pays for the quote (T132): with a transfer-only campaign the
   * transfer total carries the discount and the card total is the list price. The API prices the
   * order the same way; these are its own figures, never a sum made here.
   */
  private readonly quoteTotals = computed(() => {
    const q = this.shop.quote();
    return q && methodTotals(q, this.shop.payWith());
  });
  /** The total of the payment method chosen (T132); the cart's subtotal before the review. */
  readonly total = computed(() =>
    this.shop.money(this.quoteTotals()?.totalMinor ?? this.shop.subtotal()),
  );
  /**
   * The summary after the review, for the payment method chosen (T132): merchandise at list
   * price, the campaign's discount as its own row ("15% menos por transferencia  −$ 585") and
   * the total. Every figure is the quote's.
   */
  readonly summary = computed(() => {
    const q = this.shop.quote();
    const t = this.quoteTotals();
    if (!q || !t) return null;
    const money = (minor: number) => this.shop.money(minor, q.currency);
    return {
      products: money(t.subtotalMinor + t.savingsMinor),
      discount:
        t.savingsMinor > 0
          ? {
              label: q.campaign ? discountText(q.campaign) : "Descuento",
              amount: "\u2212" + money(t.savingsMinor),
            }
          : null,
      total: money(t.totalMinor),
    };
  });
  /**
   * Each payment option with its own total, when they differ (a transfer-only campaign, T132):
   * card the list price, transfer the discounted one and what it saves, until when.
   */
  readonly optionTotals = computed(() => {
    const q = this.shop.quote();
    const totals = q?.totals;
    if (!q || !totals || totals.card.totalMinor === totals.transfer.totalMinor)
      return null;
    const money = (minor: number) => this.shop.money(minor, q.currency);
    const saved = totals.transfer.savingsMinor;
    return {
      card: money(totals.card.totalMinor),
      transfer: money(totals.transfer.totalMinor),
      // "15% menos hasta el 31/12: ahorrás $ 585". Each half stays whole (no-break spaces), so a
      // narrow phone breaks the line between them and nowhere else.
      offer:
        saved > 0 && q.campaign
          ? [
              [
                `${q.campaign.percent}% menos`,
                endsText(this.shop.campaign()?.endsAt),
              ]
                .filter(Boolean)
                .join(" ") + ":",
              `ahorrás ${money(saved)}`,
            ]
              .map((part) => part.replace(/ /g, "\u00a0"))
              .join(" ")
          : "",
    };
  });
  /**
   * One quiet line under the total about the price the buyer is not seeing (T131, T132). Card
   * chosen while a transfer would pay less: "Por transferencia pagás $ 3.315". Before the review
   * (no quote yet) the catalog's own figures: what a transfer would pay, or what the campaign
   * already took off.
   */
  readonly priceHint = computed(() => {
    const q = this.shop.quote();
    if (q) {
      const o = this.optionTotals();
      return o && this.shop.payWith() !== "transfer" && this.shop.transferEnabled()
        ? `Por transferencia pagás ${o.transfer}`
        : "";
    }
    const campaign = this.shop.campaign();
    if (!campaign) return "";
    let list = 0;
    let charged = 0;
    let transfer = 0;
    for (const { product: p, quantity } of this.shop.cartRows()) {
      if (!p) continue;
      list += (p.listPriceMinor ?? p.priceMinor) * quantity;
      charged += p.priceMinor * quantity;
      transfer += (p.transferPriceMinor ?? p.priceMinor) * quantity;
    }
    if (transferOnly(campaign))
      return transfer < charged
        ? `Por transferencia ${this.shop.money(transfer)} · ${campaign.percent}% menos`
        : "";
    return list > charged
      ? `Ya con ${campaign.percent}% menos: ahorrás ${this.shop.money(list - charged)}`
      : "";
  });
  readonly thumbs = computed(() =>
    this.shop
      .cartRows()
      .flatMap((r) => (r.product ? [r.product.image] : []))
      .slice(0, 3),
  );
  readonly canPay = computed(
    () => this.shop.transferEnabled() || this.shop.cardEnabled(),
  );
  /** "Gratis (Pocitos)", "A coordinar", "Sin costo"… for the summary. */
  readonly shippingCost = computed(() => {
    const q = this.shop.quote();
    return shippingCost(
      q?.shipping,
      this.shop.delivering(),
      this.shop.destination()?.label ?? null,
      (minor) => this.shop.money(minor, q?.currency),
    );
  });
  /** Pago's button: card goes to Mercado Pago from this click and only from it (T72c). */
  readonly payLabel = computed(() => {
    const card = this.shop.payWith() === "card" && this.shop.cardEnabled();
    if (this.shop.busy())
      return card ? "Te llevamos a Mercado Pago…" : "Guardando…";
    if (card) return "Pagar con Mercado Pago";
    return this.canPay()
      ? "Confirmar y pagar " + this.total()
      : "Confirmar pedido";
  });
  /** "Elegí adónde te lo llevamos" when Continuar is pressed without a place. */
  readonly placeError = signal("");
  /** The phone's keyboard is open on a field: the bar steps aside until it closes. */
  readonly keyboard = signal(false);

  constructor() {
    // The visual viewport shrinks under the keyboard (iOS and Android); focus alone is not enough:
    // Android's back button hides the keyboard and leaves the field focused.
    const viewport = window.visualViewport;
    if (!viewport) return;
    const check = () =>
      this.keyboard.set(
        window.innerHeight - viewport.height * viewport.scale > 150 &&
          !!document.activeElement?.matches(
            "input:not([type=radio]):not([type=checkbox]), textarea",
          ),
      );
    viewport.addEventListener("resize", check);
    addEventListener("focusout", check);
    inject(DestroyRef).onDestroy(() => {
      viewport.removeEventListener("resize", check);
      removeEventListener("focusout", check);
    });
  }

  index(step: CheckoutStep) {
    return CHECKOUT_STEPS.indexOf(step);
  }
  done(step: CheckoutStep) {
    return this.index(step) < this.index(this.step());
  }
  /** "Ana · 091 813 234" on the folded Tus datos. */
  phoneLine() {
    return phoneDisplay(this.phone() ?? undefined);
  }
  entregaLine() {
    return deliveryLine(
      this.shop.delivering() ? (this.shop.destination()?.label ?? "") : null,
      this.address(),
      this.shop.shippingOptions()?.pickup.details,
    );
  }

  /** The bar's button, also Enter in any field: the open step's action. */
  async primary() {
    if (this.shop.busy()) return;
    if (!this.shop.user()) return this.shop.open("account");
    const step = this.step();
    if (step === "datos") await this.continueDatos();
    else if (step === "entrega") this.continueEntrega();
    else await this.confirm();
  }

  /** "Editar" of a folded step. */
  edit(step: CheckoutStep) {
    this.go(step);
  }

  private async continueDatos() {
    if (!this.phone()) return this.showInvalid("datos");
    if (!this.shop.quote()) await this.shop.review();
    if (this.shop.quote())
      this.go(stepAfterReview(this.shop.shippingOptions()));
  }

  private continueEntrega() {
    this.placeError.set("");
    if (this.shop.delivering() && !this.shop.destination()) {
      this.placeError.set("Elegí adónde te lo llevamos.");
      this.section("entrega")?.querySelector<HTMLElement>("select")?.focus();
      return;
    }
    if (this.form().invalid) return this.showInvalid("entrega");
    // Same check as the API (409 ADDRESS_ZONE_MISMATCH), with the same words.
    const to = this.shop.shipTo();
    const mismatch =
      to?.method === "delivery" &&
      addressMismatch(this.shop.shippingOptions(), to.zoneId, this.address());
    if (mismatch) {
      this.shop.error.set(mismatch);
      return;
    }
    this.go("pago");
  }

  private async confirm() {
    const phone = this.phone();
    if (!phone) return this.showInvalid("datos");
    if (this.form().invalid) return this.showInvalid("entrega");
    await this.shop.checkout(phone, this.address());
  }

  /** Opens the step with the problem, shows every field's message and focuses the first one. */
  private showInvalid(step: CheckoutStep) {
    this.form().form.markAllAsTouched();
    // The address fields (OnPush) re-render their messages on an edit.
    this.delivery()?.edited();
    this.chosen.set(step);
    afterNextRender(
      () =>
        this.section(step)
          ?.querySelector<HTMLElement>(
            "input.ng-invalid, select.ng-invalid, textarea.ng-invalid, input[aria-invalid=true], #contact-phone",
          )
          ?.focus(),
      { injector: this.injector },
    );
  }

  private go(step: CheckoutStep) {
    this.chosen.set(step);
    this.placeError.set("");
    // The new step's title takes the focus and the top of the screen (below the header). On
    // desktop the page starts from the top: the steps fit, and the sticky summary stays whole.
    afterNextRender(
      () => {
        const section = this.section(step);
        section
          ?.querySelector<HTMLElement>("h2")
          ?.focus({ preventScroll: true });
        const behavior = scrollBehavior();
        if (matchMedia(`(min-width: ${DESKTOP}px)`).matches)
          window.scrollTo({ top: 0, behavior });
        else section?.scrollIntoView({ block: "start", behavior });
      },
      { injector: this.injector },
    );
  }

  private section(step: CheckoutStep) {
    return this.host.nativeElement.querySelector<HTMLElement>(`#step-${step}`);
  }
}
