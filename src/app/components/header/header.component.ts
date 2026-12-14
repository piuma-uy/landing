import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  effect,
  signal,
  inject,
} from "@angular/core";
import { bannerText } from "../../commerce/campaign";
import { CommerceService } from "../../commerce/commerce.service";
import { SITE_CONFIG } from "../../core/site-config";
import { SocialLinksComponent } from "../../shared/social-links/social-links.component";

@Component({
  selector: "app-header",
  standalone: true,
  imports: [SocialLinksComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./header.component.html",
  styleUrl: "./header.component.scss",
})
export class HeaderComponent {
  readonly shop = inject(CommerceService);
  readonly config = SITE_CONFIG;
  readonly menuOpen = signal(false);
  readonly scrolled = signal(false);

  readonly navLinks = [{ label: "Catálogo", fragment: "catalogo" }];
  /**
   * Campaign strip (T131): "15% OFF en toda la tienda · hasta el 31/12", from GET /products. It
   * sits on top of the fixed header; `has-campaign` on <html> makes --header-height count it, so
   * every page that leaves room for the header leaves room for it too.
   */
  readonly campaignText = computed(() => {
    const campaign = this.shop.selling() ? this.shop.campaign() : null;
    return campaign ? bannerText(campaign) : "";
  });

  constructor() {
    effect(() =>
      document.documentElement.classList.toggle("has-campaign", !!this.campaignText()),
    );
  }

  toggleMenu(): void {
    this.menuOpen.update((open) => !open);
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  @HostListener("window:scroll")
  onScroll(): void {
    this.scrolled.set(window.scrollY > 12);
  }
}
