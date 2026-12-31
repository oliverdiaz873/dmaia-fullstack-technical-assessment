# Diseño de base de datos (PostgreSQL + Prisma)

> **Estado: PROPUESTA PENDIENTE DE APROBACIÓN — no implementada.**
> Esta etapa solo deja configurado Prisma (`apps/api/prisma/schema.prisma`) con el generador y la fuente de datos PostgreSQL. **No hay modelos definidos ni migraciones ejecutadas.** El diseño definitivo se aprobará antes de la Etapa 2.

## Configuración actual

- Proveedor: `postgresql`, URL desde `env("DATABASE_URL")` (ver `.env.example`).
- Generador: `prisma-client-js`.
- Sin modelos todavía: no se afirma ninguna conexión real a una base de datos.

## Propuesta conceptual (a validar)

Entidades candidatas, derivadas del enunciado de la prueba:

| Entidad propuesta | Propósito |
|---|---|
| `Order` (pedido) | Texto libre ingresado por la persona ("como por WhatsApp") y resultado de su interpretación. |
| `Invoice` (factura) | Borrador/factura con cliente, líneas, subtotal, ITBIS (18 %) y total; número consecutivo único; estado (borrador, aceptada, rechazada, pendiente de reenvío…). |
| `InvoiceLine` | Detalle por producto/servicio: descripción, cantidad, precio unitario, descuento si aplica. |
| `ExternalSubmission` | Registro de cada envío al servicio externo simulado: estado, código de confirmación o motivo de rechazo, e clave de idempotencia para reintentos sin duplicar. |

Relaciones y restricciones candidatas (pendientes de decisión):

- Un pedido genera como máximo una factura (los pedidos ambiguos o maliciosos no deben emitir factura).
- El número de factura consecutivo debe ser único (`@unique`) y asignarse solo en el momento correcto para no quemar números en rechazos ni duplicar en reintentos.
- Los montos monetarios deberían guardarse en centavos (enteros) para evitar errores de redondeo; el ITBIS se calcula sobre subtotal (o se desglosa cuando viene "incluido").
- Cada intento de envío al servicio externo queda trazado; el reintento reutiliza la misma factura gracias a una clave de idempotencia.

## Pendiente de aprobación

1. Modelo de datos definitivo y campos exactos.
2. Estrategia de numeración consecutiva (secuencia de BD vs. contador transaccional).
3. Representación de montos y redondeo.
4. Relación pedido ↔ factura y tratamiento de casos sin factura (ambiguo / inyección).
