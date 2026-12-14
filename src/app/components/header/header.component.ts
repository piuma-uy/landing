import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  effect,
  signal,
  inject,
} from "@angular/core";
import { noticeParts } from "../../commerce/campaign";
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
   * The campaign's notice (T131, T132): "15% menos pagando por transferencia · hasta el 31/12",
   * from GET /products, in parts so only the figure carries the accent. A line of the header
   * itself, on every screen; `has-campaign` on <html> makes --header-height count it, so every
   * page that leaves room for the header leaves room for it too.
   */
  readonly notice = computed(() => {
    const campaign = this.shop.selling() ? this.shop.campaign() : null;
    return campaign ? noticeParts(campaign) : null;
  });

  constructor() {
    effect(() =>
      document.documentElement.classList.toggle("has-campaign", !!this.notice()),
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
