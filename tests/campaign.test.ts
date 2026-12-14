// T131: campaign discount in the storefront and the panel. Prices come from the API; these are the
// helpers around them (strip text, Montevideo dates, status, the panel's preview, form).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bannerText,
  discountBadge,
  endsText,
  savingsOf,
} from "../src/app/commerce/campaign.ts";
import {
  campaignState,
  fromLocalInput,
  previewMinor,
  startsText,
  suggestedLabel,
  toLocalInput,
} from "../src/app/commerce/campaign-panel.ts";
import {
  applySection,
  firstIncomplete,
  sectionForm,
  sectionIncomplete,
  sectionProblems,
  sectionStatus,
} from "../src/app/commerce/settings-form.ts";
import { historyItem } from "../src/app/commerce/settings-history-items.ts";
import { settingsInput, type Settings } from "../src/app/commerce/transfer.ts";
import { adaptCatalog } from "../src/app/core/catalog-adapter.ts";
import type { Product } from "../src/app/commerce/commerce.service.ts";

test("strip: label and the last day in Montevideo", () => {
  // Ends at midnight of 1/1 in Montevideo (03:00 UTC): the last day is 31/12.
  assert.equal(endsText("2027-01-01T03:00:00.000Z"), "hasta el 31/12");
  assert.equal(
    endsText("2026-12-20T21:00:00.000Z"),
    "hasta el 20/12 a las 18:00",
  );
  assert.equal(endsText(null), "");
  assert.equal(endsText("no"), "");
  assert.equal(
    bannerText({
      percent: 15,
      label: "15% OFF en toda la tienda",
      endsAt: "2027-01-01T03:00:00.000Z",
    }),
    "15% OFF en toda la tienda · hasta el 31/12",
  );
  assert.equal(
    bannerText({ percent: 15, label: "15% OFF", endsAt: null }),
    "15% OFF",
  );
  assert.equal(
    startsText("2026-12-15T03:00:00.000Z"),
    "empieza el 15/12 a las 00:00",
  );
  assert.equal(discountBadge(15), "−15%");
  assert.equal(suggestedLabel(20), "20% OFF en toda la tienda");
});

test("datetime-local values are Montevideo time (UTC−3) both ways", () => {
  assert.equal(toLocalInput("2026-12-15T03:00:00.000Z"), "2026-12-15T00:00");
  assert.equal(toLocalInput(undefined), "");
  assert.equal(fromLocalInput("2026-12-15T00:00"), "2026-12-15T00:00:00-03:00");
  assert.equal(
    Date.parse(fromLocalInput("2026-12-15T00:00")!),
    Date.parse("2026-12-15T03:00:00.000Z"),
  );
  assert.equal(fromLocalInput(""), null);
  assert.equal(fromLocalInput("2026-02-30T10:00"), null);
  assert.equal(fromLocalInput("15/12/2026"), null);
});

test("status: the API's window rule", () => {
  const c = {
    enabled: true,
    startsAt: "2026-12-15T03:00:00.000Z",
    endsAt: "2027-01-01T03:00:00.000Z",
  };
  assert.equal(campaignState(c, Date.parse("2026-12-15T02:59:59Z")), "scheduled");
  assert.equal(campaignState(c, Date.parse("2026-12-15T03:00:00Z")), "running");
  assert.equal(campaignState(c, Date.parse("2027-01-01T03:00:00Z")), "ended");
  assert.equal(campaignState({ ...c, enabled: false }, 0), "off");
  assert.equal(campaignState({ enabled: true }, 0), "running");
});

test("preview: the same rounding as the API ($ 3.900 → $ 3.315)", () => {
  // Same cases as piuma-backend tests/campaign.test.ts.
  assert.equal(previewMinor(390000, 15), 331500);
  assert.equal(previewMinor(391000, 15), 332400);
  assert.equal(previewMinor(390500, 15), 331900);
  assert.equal(previewMinor(45050, 15), 38300);
  assert.equal(previewMinor(100, 90), 100);
  assert.equal(previewMinor(1077, 1), 1000);
  assert.equal(previewMinor(1, 50), 1);
});

test("savings: list minus charged over the lines", () => {
  assert.equal(
    savingsOf([
      { quantity: 2, priceMinor: 331500, listPriceMinor: 390000 },
      { quantity: 1, priceMinor: 38300, listPriceMinor: 45000 },
      { quantity: 1, priceMinor: 1000 },
    ]),
    2 * 58500 + 6700,
  );
});

const settings = (campaign?: Settings["campaign"]): Settings => ({
  transfer: {
    enabled: false,
    instructions: {
      bank: "",
      accountType: "",
      accountNumber: "",
      holder: "",
      currency: "UYU",
      note: "",
    },
    holdHours: 48,
  },
  card: { holdHours: 24 },
  orders: { maxOpenPerUser: 3, pendingHoldHours: 48 },
  contact: { whatsappNumber: "+59899123456" },
  notifications: { whatsappEnabled: true, shopEmail: "ventas@example.test" },
  shipping: {
    pickup: { enabled: true, details: "" },
    delivery: { enabled: false, zones: [], freeFromMinor: null },
  },
  ...(campaign ? { campaign } : {}),
  version: 4,
  updatedAt: null,
  updatedBy: null,
});

test("Configuración → Campaña: form, problems and the PUT body", () => {
  const s = settings({ enabled: false, percent: 15, label: "" });
  const f = sectionForm("campaign", s);
  assert.deepEqual(f, {
    enabled: false,
    percent: 15,
    label: "",
    startsAt: "",
    endsAt: "",
  });
  // A campaign is never "missing data": it does not open the section by itself.
  assert.equal(sectionIncomplete("campaign", s), false);
  assert.notEqual(firstIncomplete(s), "campaign");
  f.enabled = true;
  f.startsAt = "2026-12-15T00:00";
  f.endsAt = "2027-01-01T00:00";
  assert.deepEqual(sectionProblems("campaign", f, s), {});
  // Empty text: the suggested one. Dates go with the Montevideo offset.
  const next = applySection("campaign", f, s);
  assert.deepEqual(next.campaign, {
    enabled: true,
    percent: 15,
    label: "15% OFF en toda la tienda",
    startsAt: "2026-12-15T00:00:00-03:00",
    endsAt: "2027-01-01T00:00:00-03:00",
  });
  assert.deepEqual(settingsInput(next).campaign, {
    enabled: true,
    percent: 15,
    label: "15% OFF en toda la tienda",
    startsAt: "2026-12-15T00:00:00-03:00",
    endsAt: "2027-01-01T00:00:00-03:00",
  });
  // Without limits the API gets null (no limit).
  const open = applySection(
    "campaign",
    { ...f, startsAt: "", endsAt: "" },
    s,
  );
  assert.deepEqual(settingsInput(open).campaign, {
    enabled: true,
    percent: 15,
    label: "15% OFF en toda la tienda",
    startsAt: null,
    endsAt: null,
  });
  // The other sections go back as they were.
  assert.deepEqual(next.transfer, s.transfer);
  // An API without campaigns (before T131) gets none.
  assert.equal("campaign" in settingsInput(settings()), false);

  assert.deepEqual(
    sectionProblems("campaign", { ...f, percent: 0 }, s),
    { percent: "Entre 1 y 90 %." },
  );
  assert.deepEqual(
    sectionProblems("campaign", { ...f, percent: 95 }, s),
    { percent: "Entre 1 y 90 %." },
  );
  assert.ok(sectionProblems("campaign", { ...f, label: "x".repeat(61) }, s)["label"]);
  assert.deepEqual(
    sectionProblems(
      "campaign",
      { ...f, startsAt: "2027-01-01T00:00", endsAt: "2026-12-15T00:00" },
      s,
    ),
    { endsAt: "Tiene que terminar después de empezar." },
  );
  // Folded: its state in one line.
  assert.equal(
    sectionStatus("campaign", { ...f, startsAt: "", endsAt: "" }, String),
    "En curso · 15% OFF",
  );
  assert.equal(
    sectionStatus("campaign", { ...f, enabled: false }, String),
    "Apagada",
  );
  // Stored dates come back as Montevideo wall clock.
  assert.equal(
    sectionForm("campaign", {
      ...s,
      campaign: {
        enabled: true,
        percent: 15,
        label: "x",
        startsAt: "2026-12-15T03:00:00.000Z",
      },
    }).startsAt,
    "2026-12-15T00:00",
  );
});

test("history: the campaign before → after", () => {
  const item = historyItem(
    {
      version: 5,
      changedAt: "2026-12-14T15:00:00.000Z",
      changedBy: "sub",
      changedByEmail: "admin@example.test",
      sensitive: true,
      shopEmail: null,
      changes: [
        {
          field: "campaign",
          before: { enabled: false, percent: 15, label: "" },
          after: {
            enabled: true,
            percent: 15,
            label: "15% OFF en toda la tienda",
            endsAt: "2027-01-01T03:00:00.000Z",
          },
        },
      ],
    },
    "admin@example.test",
    Date.parse("2026-12-14T16:00:00.000Z"),
  )!;
  assert.equal(item.what, "cambiaste la campaña");
  assert.deepEqual(item.details, [
    {
      label: "Campaña",
      before: "Apagada · 15%",
      after: "Activa · 15% · «15% OFF en toda la tienda» · hasta 01/01 00:00",
    },
  ]);
});

test("catalog: the API's list price rides along for the struck price", () => {
  const product = (sku: string, color: string, priceMinor: number, listPriceMinor?: number): Product => ({
    sku,
    productId: "saten",
    categoryId: "sabanas",
    name: "Sábanas satén",
    size: "Queen",
    color,
    description: "",
    image: "assets/x.webp",
    priceMinor,
    ...(listPriceMinor ? { listPriceMinor } : {}),
    stock: 3,
    active: true,
    currency: "UYU",
    version: 1,
  });
  const [category] = adaptCatalog(
    [],
    [product("a", "Beige", 331500, 390000), product("b", "Gris", 331500, 390000)],
  );
  const variant = category!.types[0]!.variants[0]!;
  assert.equal(variant.price, 3315);
  assert.deepEqual(variant.priceByColor, { Beige: 331500, Gris: 331500 });
  assert.deepEqual(variant.listPriceByColor, { Beige: 390000, Gris: 390000 });
  // Without a campaign there is nothing to strike through.
  const [plain] = adaptCatalog([], [product("a", "Beige", 390000)]);
  assert.equal(plain!.types[0]!.variants[0]!.listPriceByColor, undefined);
});
