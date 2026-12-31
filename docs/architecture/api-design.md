# Diseño de la API

> **Estado: Etapa 1 — único endpoint implementado: `GET /api/health`.**
> El resto son contratos *previstos* para etapas posteriores; no existen todavía.

## Implementado

| Método | Ruta | Descripción | Respuesta |
|---|---|---|---|
| GET | `/api/health` | Verificación de que la API responde. | `200 { "status": "ok" }` |

## Previsto (no implementado)

| Método | Ruta prevista | Propósito previsto |
|---|---|---|
| POST | `/api/orders` | Recibir un pedido en lenguaje natural y validarlo. |
| POST | `/api/orders/interpret` | Interpretar el pedido (parser de IA simulado) y devolver un borrador o pedir aclaración. |
| PATCH | `/api/invoices/:id` | Corregir un borrador (cliente, líneas, cantidades, precios). |
| POST | `/api/invoices/:id/confirm` | Confirmar: calcular ITBIS, asignar número consecutivo y persistir. |
| POST | `/api/invoices/:id/submit` | Enviar al servicio externo simulado (aceptada / rechazada / sin respuesta) con reintento idempotente. |
| GET | `/api/invoices` | Listar facturas guardadas. |

## Convenciones previstas

- Validación de entrada con Zod (esquemas compartidos en `packages/shared` cuando corresponda).
- Cálculos monetarios y de ITBIS en el backend, nunca solo en el frontend.
- Errores del servicio externo simulado devuelven el motivo y permiten corregir/reintentar sin duplicar la factura.
- Sin claves ni datos reales en código ni en repositorio.
