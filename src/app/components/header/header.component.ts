import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  effect,
  signal,
  inject,
  viewChild,
} from "@angular/core";
import { noticeText } from "../../commerce/campaign";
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
   * The campaign's notice (T134): a beige band above the bar, on every screen, with a headline
   * ("En diciembre, 15% menos por transferencia") and a second line ("Hasta el 31/12 · con
   * tarjeta, el precio de lista"), both written from the campaign of GET /products.
   */
  readonly notice = computed(() => {
    const campaign = this.shop.selling() ? this.shop.campaign() : null;
    return campaign ? noticeText(campaign, Date.now()) : null;
  });
  private readonly band = viewChild<ElementRef<HTMLElement>>("band");

  constructor() {
    // The band is as tall as its text needs (one line each on most screens, more with a long
    // headline on a narrow phone): its real height goes to --campaign-notice, which
    // --header-height adds, so every page that leaves room for the header leaves room for it.
    const root = document.documentElement.style;
    const sized = new ResizeObserver(([entry]) =>
      root.setProperty(
        "--campaign-notice",
        (entry!.target as HTMLElement).offsetHeight + "px",
      ),
    );
    effect((onCleanup) => {
      const band = this.band()?.nativeElement;
      if (band) {
        sized.observe(band);
        onCleanup(() => sized.unobserve(band));
      } else root.removeProperty("--campaign-notice");
    });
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
