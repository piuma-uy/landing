import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SITE_CONFIG } from "../src/app/core/site-config.ts";
import type { Category } from "../src/app/models/catalog.model.ts";
import { LEGAL_PAGES } from "../src/app/core/legal-pages.ts";
import {
  DEVELOPER_CREDIT,
  DEVELOPER_CREDIT_IN_PROD,
  developerCredit,
} from "../src/app/core/developer-credit.ts";
import { FOOTER_CREDIT, SITE_ENV } from "../src/app/core/site-env.ts";
import { prerenderPages } from "../scripts/seo.ts";

const TEXT =
  "Sitio desarrollado por Guillermo Storace · ¿Querés una tienda como esta? Escribime en LinkedIn";
const URL_LINKEDIN = "https://www.linkedin.com/in/guillermo-storace-alfaro/";

const categories: Category[] = JSON.parse(
  await readFile(new URL("../src/assets/data/catalog.json", import.meta.url), "utf8"),
);
const index = await readFile(new URL("../src/index.html", import.meta.url), "utf8");
const site = { ...SITE_CONFIG, url: "https://piuma.uy", legalPages: LEGAL_PAGES };
// Lo mismo que arma scripts/prerender.ts con SITE_ENV=dev y con SITE_ENV=prod (con el crédito todavía
// apagado en prod, así pasar DEVELOPER_CREDIT_IN_PROD a true no rompe estos tests).
const devPages = prerenderPages(index, { ...site, developerCredit: developerCredit("dev") }, categories);
const prodPages = prerenderPages(index, { ...site, developerCredit: developerCredit("prod", false) }, categories);
const footer = (html: string) => html.match(/<footer>([\s\S]*?)<\/footer>/)![1]!;
const template = await readFile(
  new URL("../src/app/components/footer/footer.component.html", import.meta.url),
  "utf8",
);

test("crédito del desarrollador: texto en voseo y enlace a LinkedIn (T122)", () => {
  assert.equal(`${DEVELOPER_CREDIT.text} ${DEVELOPER_CREDIT.linkLabel}`, TEXT);
  assert.equal(DEVELOPER_CREDIT.url, URL_LINKEDIN);
});

test("sólo en dev; en prod, únicamente con DEVELOPER_CREDIT_IN_PROD (T122)", () => {
  assert.equal(developerCredit("dev"), DEVELOPER_CREDIT);
  assert.equal(developerCredit("prod", false), null);
  assert.equal(developerCredit("prod", true), DEVELOPER_CREDIT);
  assert.equal(developerCredit("prod"), DEVELOPER_CREDIT_IN_PROD ? DEVELOPER_CREDIT : null);
  // ng serve y node --test no definen PIUMA_SITE_ENV: dev, con el crédito.
  assert.equal(SITE_ENV, "dev");
  assert.equal(FOOTER_CREDIT, DEVELOPER_CREDIT);
});

test("prerender de dev: el crédito cierra el pie de cada página, en pestaña nueva (T122)", () => {
  const link =
    `<a href="${URL_LINKEDIN}" target="_blank" rel="noopener noreferrer">${DEVELOPER_CREDIT.linkLabel}</a>`;
  for (const page of devPages) {
    const html = footer(page.html);
    assert.ok(html.endsWith(`<p>${DEVELOPER_CREDIT.text} ${link}</p>`), page.path);
    assert.equal(html.match(/linkedin/gi)?.length, 2, `${page.path}: un solo enlace`);
  }
});

test("prerender de prod: sin rastro del crédito; con DEVELOPER_CREDIT_IN_PROD, igual que dev (T122)", () => {
  assert.equal(prodPages.length, devPages.length);
  for (const page of prodPages) {
    assert.ok(!/linkedin/i.test(page.html), page.path);
    assert.ok(!page.html.includes("Sitio desarrollado por"), page.path);
  }
  // Sin el campo (como los sitios de los otros tests), tampoco.
  assert.ok(prerenderPages(index, site, categories).every((p) => !/linkedin/i.test(p.html)));
  // Encendido en prod: las mismas páginas que dev.
  assert.deepEqual(
    prerenderPages(index, { ...site, developerCredit: developerCredit("prod", true) }, categories),
    devPages,
  );
});

test("pie de la app: el crédito sale de FOOTER_CREDIT, abajo de todo y antes del costo de la página (T122)", async () => {
  const component = await readFile(
    new URL("../src/app/components/footer/footer.component.ts", import.meta.url),
    "utf8",
  );
  assert.match(component, /readonly credit = FOOTER_CREDIT;/);
  // Ni el texto ni la URL en la plantilla: con FOOTER_CREDIT en null (prod) no se dibuja nada.
  assert.ok(!/linkedin|desarrollado/i.test(template));
  const block = template.match(/@if \(credit; as dev\) \{([\s\S]*?)\n\s*\}\n/)![1]!;
  assert.match(block, /^\s*<p class="footer__credit">\s*\{\{ dev\.text \}\}\s*<a [^>]*>\{\{\s*dev\.linkLabel\s*\}\}<\/a>\s*<\/p>\s*$/);
  assert.match(block, /<a \[href\]="dev\.url" target="_blank" rel="noopener noreferrer">/);
  // Un enlace común: sin imágenes, scripts ni iframes de LinkedIn.
  assert.ok(!/<(img|script|iframe|link)\b/.test(block));
  const bottom = template.indexOf('class="footer__bottom"');
  const rights = template.indexOf("Todos los derechos reservados.");
  const credit = template.indexOf("@if (credit; as dev)");
  const cost = template.indexOf("@if (cost(); as c)");
  assert.ok(bottom < rights && rights < credit && credit < cost, "orden: ©, crédito, costo");
});
