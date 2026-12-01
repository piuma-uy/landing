import { test } from "node:test";
import assert from "node:assert/strict";
import {
  paidOrderSummary,
  REFUND_PROVIDER_MESSAGE,
  refundByCard,
  refundErrorMessage,
  refundExplanation,
  refundMethodLabel,
  refundSummary,
  unitsSold,
} from "../src/app/commerce/paid-orders.ts";

const order = (
  id: string,
  paidAt: string | undefined,
  quantities: number[],
) => ({
  id,
  paidAt,
  createdAt: "2026-10-01T12:00:00.000Z",
  paymentMethod: "transfer",
  items: quantities.map((quantity) => ({ quantity })),
});

test("one order of two different pillows is one row: two products, three units", () => {
  assert.equal(
    paidOrderSummary(order("a", "2026-10-26T12:00:00.000Z", [1, 2])),
    "2 productos · 3 unidades · Transferencia",
  );
  assert.equal(
    paidOrderSummary({
      ...order("b", undefined, [1]),
      paymentMethod: "card",
    }),
    "1 producto · 1 unidad · Tarjeta",
  );
});

test("units sold add every month", () => {
  assert.equal(unitsSold([{ unitsSold: 3 }, { unitsSold: 4 }]), 7);
  assert.equal(unitsSold([]), 0);
});

test("refund (T125): card goes back through Mercado Pago, a transfer is only recorded", () => {
  const card = { paymentId: "1324567890" };
  const transfer = {};
  assert.equal(refundByCard(card), true);
  assert.equal(refundByCard(transfer), false);
  assert.equal(
    refundExplanation(card),
    "Se devuelve la plata a la tarjeta del comprador por Mercado Pago.",
  );
  assert.equal(
    refundExplanation(transfer),
    "Devolvé la plata por transferencia desde tu banco; acá queda registrado.",
  );
  assert.equal(refundMethodLabel(card), "Tarjeta (Mercado Pago)");
  assert.equal(refundMethodLabel(transfer), "Transferencia");
});

test("refunded orders read how the money and the stock went back", () => {
  assert.equal(
    refundSummary({ refund: { method: "mercadopago", restocked: true } }),
    "Tarjeta · stock repuesto",
  );
  assert.equal(
    refundSummary({ refund: { method: "transfer", restocked: false } }),
    "Transferencia · sin reponer stock",
  );
  assert.equal(
    refundSummary({
      refundedBy: "mercadopago",
      refund: { method: "mercadopago", restocked: true },
    }),
    "Tarjeta · stock repuesto · desde Mercado Pago",
  );
});

test("a failed refund says whether anything was refunded", () => {
  for (const code of ["PROVIDER_ERROR", "PROVIDER_TIMEOUT", "NETWORK_ERROR"])
    assert.equal(refundErrorMessage(code, "x"), REFUND_PROVIDER_MESSAGE);
  assert.match(
    refundErrorMessage("PAYMENT_NOT_TRUSTED", "x"),
    /no se devolvió nada/,
  );
  assert.match(
    refundErrorMessage("INVALID_ORDER_STATE", "x"),
    /ya no está pagado/,
  );
  // The API's own explanation (partial refund in Mercado Pago, missing product…).
  assert.equal(
    refundErrorMessage("REFUND_NOT_POSSIBLE", "El pago ya tiene una devolución parcial"),
    "El pago ya tiene una devolución parcial",
  );
});
