// "Pedidos pagados" del Resumen (T76): la lista de lo que cuentan las métricas, un pedido por fila
// aunque tenga varios productos o unidades.
export interface PaidOrder {
  paymentMethod: string;
  items: { quantity: number }[];
}

/** Paid orders shown at first; the rest behind "Ver más pedidos pagados". */
export const PAID_PREVIEW = 5;

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** "2 productos · 3 unidades · Transferencia". */
export function paidOrderSummary(order: PaidOrder) {
  const units = order.items.reduce((s, i) => s + i.quantity, 0);
  return [
    plural(order.items.length, "producto", "productos"),
    plural(units, "unidad", "unidades"),
    order.paymentMethod === "card" ? "Tarjeta" : "Transferencia",
  ].join(" · ");
}

/** The units of every month of /admin/metrics. */
export const unitsSold = (metrics: { unitsSold: number }[]) =>
  metrics.reduce((s, m) => s + m.unitsSold, 0);

// "Devolver pedido" (T125): a paid order given back whole from the Resumen. Contract:
// POST /admin/orders/{id}/refund in ../piuma-backend/openapi.yaml.
export interface RefundableOrder {
  /** Set on card orders Mercado Pago settled: the refund goes back through it. */
  paymentId?: string;
}
export interface RefundedOrder {
  refundedBy?: string;
  refund?: { method: string; restocked: boolean };
}

/** Card orders are refunded by the API through Mercado Pago; transfers are only recorded. */
export const refundByCard = (order: RefundableOrder) => !!order.paymentId;

export const REFUND_CARD_TEXT =
  "Se devuelve la plata a la tarjeta del comprador por Mercado Pago.";
export const REFUND_TRANSFER_TEXT =
  "Devolvé la plata por transferencia desde tu banco; acá queda registrado.";

/** What happens with the money, as the confirmation explains it. */
export const refundExplanation = (order: RefundableOrder) =>
  refundByCard(order) ? REFUND_CARD_TEXT : REFUND_TRANSFER_TEXT;

/** "Tarjeta (Mercado Pago)" or "Transferencia". */
export const refundMethodLabel = (order: RefundableOrder) =>
  refundByCard(order) ? "Tarjeta (Mercado Pago)" : "Transferencia";

/** "Tarjeta · stock repuesto", "Transferencia · sin reponer stock", "… · desde Mercado Pago". */
export function refundSummary(order: RefundedOrder) {
  const card = order.refund?.method === "mercadopago";
  return [
    card ? "Tarjeta" : "Transferencia",
    order.refund?.restocked ? "stock repuesto" : "sin reponer stock",
    ...(order.refundedBy === "mercadopago" ? ["desde Mercado Pago"] : []),
  ].join(" · ");
}

/** Mercado Pago did not answer or answered something else: nothing was refunded. */
const PROVIDER_FAILURES = [
  "PROVIDER_ERROR",
  "PROVIDER_TIMEOUT",
  "PROVIDER_UNAVAILABLE",
  "REFUND_REJECTED",
  "SERVER_ERROR",
  "NETWORK_ERROR",
];
export const REFUND_PROVIDER_MESSAGE =
  "No se pudo devolver: Mercado Pago no respondió bien y no se tocó nada. Probá de nuevo en unos minutos.";
export const REFUND_NOT_TRUSTED_MESSAGE =
  "El pago en Mercado Pago no coincide con este pedido, así que no se devolvió nada. Revisalo en Mercado Pago.";
export const REFUND_STATE_MESSAGE =
  "Este pedido ya no está pagado (cambió mientras tanto). Actualizá el panel para ver cómo quedó.";

/** What the confirmation shows when the refund failed; `message` is the API's own text. */
export function refundErrorMessage(code: string, message: string) {
  if (PROVIDER_FAILURES.includes(code)) return REFUND_PROVIDER_MESSAGE;
  if (code === "PAYMENT_NOT_TRUSTED") return REFUND_NOT_TRUSTED_MESSAGE;
  if (code === "INVALID_ORDER_STATE") return REFUND_STATE_MESSAGE;
  return message;
}
