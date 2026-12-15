import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
} from "@angular/core";
import { Meta } from "@angular/platform-browser";
import { AnalyticsService } from "./services/analytics.service";
import { CommerceService } from "./commerce/commerce.service";
import { CommerceComponent } from "./commerce/commerce.component";
import { HeaderComponent } from "./components/header/header.component";
import { HeroComponent } from "./components/hero/hero.component";
import { CatalogComponent } from "./components/catalog/catalog.component";
import { AboutComponent } from "./components/about/about.component";
import { ContactComponent } from "./components/contact/contact.component";
import { FooterComponent } from "./components/footer/footer.component";
import { ShippingPolicyComponent } from "./components/shipping-policy/shipping-policy.component";
import { LegalPageComponent } from "./components/legal-page/legal-page.component";
import { NotFoundComponent } from "./components/not-found/not-found.component";
import { WithdrawalComponent } from "./components/withdrawal/withdrawal.component";
import { WhatsappFabComponent } from "./shared/whatsapp-fab/whatsapp-fab.component";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [
    HeaderComponent,
    CommerceComponent,
    HeroComponent,
    CatalogComponent,
    AboutComponent,
    ContactComponent,
    FooterComponent,
    ShippingPolicyComponent,
    LegalPageComponent,
    NotFoundComponent,
    WithdrawalComponent,
    WhatsappFabComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Lugar del contacto mientras llega su chunk: el alto de una pantalla chica, así el pie no salta.
  styles: `
    .contact-placeholder {
      display: block;
      min-height: 60vh;
    }
  `,
  template: `
    <app-header />
    <main>
      <app-commerce />
      @if (shop.notFound() && (!shop.enabled || shop.view() === "shop")) {
        @defer {
          <app-not-found />
        }
      } @else if (shop.withdrawalPage() && (!shop.enabled || shop.view() === "shop")) {
        <!-- «Botón de arrepentimiento» (T109): su formulario, en su propio chunk. -->
        @defer (on immediate) {
          <app-withdrawal />
        }
      } @else if (shop.legalPage() && (!shop.enabled || shop.view() === "shop")) {
        <!-- Privacidad, términos y cambios (T89): texto largo, en su propio chunk. -->
        @defer (on immediate) {
          <app-legal-page [page]="shop.legalPage()!" />
        }
      } @else if (shop.shippingPage() && (!shop.enabled || shop.view() === "shop")) {
        <app-shipping-policy />
      } @else if (!shop.enabled || shop.view() === "shop") {
        <app-hero />
        <app-catalog />
        <app-about />
        <!-- Al final del inicio y con su formulario (@angular/forms, ~60 kB): se carga cuando el
             navegador queda libre o al acercarse (T134). El ancla #contacto existe desde el principio. -->
        @defer (on idle; on viewport) {
          <app-contact />
        } @placeholder {
          <section id="contacto" class="contact-placeholder"></section>
        }
      }
    </main>
    <app-footer />
    @if (shop.view() !== "admin") {
      <app-whatsapp-fab />
    }
  `,
})
export class AppComponent {
  readonly shop = inject(CommerceService);
  constructor() {
    void this.shop.initialize();
    const analytics = inject(AnalyticsService);
    analytics.pageview();
    analytics.trackWhatsappClicks();
    // Cuenta, carrito, pedidos y admin se ven en la misma URL pero no son contenido indexable; la
    // 404 tampoco (trae su noindex en el HTML).
    const meta = inject(Meta);
    effect(() => {
      if (this.shop.view() === "shop" && !this.shop.notFound()) meta.removeTag('name="robots"');
      else meta.updateTag({ name: "robots", content: "noindex" });
    });
  }
}
