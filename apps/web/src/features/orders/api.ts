import { apiRequest } from "../../lib/api/client";
import type { CreateOrderResponse, OrderDetailResponse } from "../../lib/api/types";

/**
 * Interpretación real del pedido (`POST /api/v1/orders`): el backend
 * clasifica el texto y, si está completo, crea el borrador. La clave de
 * idempotencia la genera la página por acción intencional.
 */
export function createOrder(rawText: string, idempotencyKey: string): Promise<CreateOrderResponse> {
  return apiRequest<CreateOrderResponse>("/api/v1/orders", {
    method: "POST",
    body: { rawText },
    idempotencyKey,
  });
}

/** Pedido completo por id (único lugar donde el DTO expone `rawText`). */
export function getOrder(id: string, signal?: AbortSignal): Promise<OrderDetailResponse> {
  return apiRequest<OrderDetailResponse>(`/api/v1/orders/${id}`, { signal });
}
