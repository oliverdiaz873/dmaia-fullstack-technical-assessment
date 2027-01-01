# Diseño de la API — Etapa 2.1 (definitivo)

> **Estado: contratos definitivos de diseño, API de negocio implementada por completo (B6.1–B6.5): `GET /api/health`, fundación HTTP, `POST/GET /api/v1/orders*`, `GET /api/v1/invoices*`, `GET …/submissions`, `PATCH /api/v1/invoices/:id`, `POST …/confirm` y `POST …/submit`.** Diseño de datos asociado: [database-design.md](database-design.md).

## Convenciones

- **Prefijo versionado `/api/v1`** para todos los endpoints de negocio (decidido en B6.1); las rutas se organizarán por feature en `src/features/*` y compartirán la infraestructura de `src/lib/http/`.
- **Dinero:** siempre centavos enteros (`unitPriceCents`, `subtotalCents`, `itbisCents`, `totalCents`); porcentajes en puntos básicos (`discountBps`, `taxRateBps`). Ningún monto viaja como `float` de JSON.
- **Validación:** Zod en la frontera (esquemas compartidos en `packages/shared`). Límites: `rawText` 1–2000 caracteres; ≥1 línea (máx. 100); `quantity` 1…1 000 000; `unitPriceCents` ≥ 0 y totales dentro del límite `Int` de PostgreSQL; `discountBps` 0…10000.
- **Errores:** sobre `{ "error": { "code": "...", "message": "...", "details": {...} } }`. Los veredictos del servicio externo simulado (aceptada/rechazada/sin respuesta) son **resultados de negocio en respuestas 200/201**, no errores HTTP. Implementado en B6.1 (`src/lib/http/error-handler.ts`): errores de dominio → su código HTTP del catálogo; `ZodError` → 422 `VALIDATION_ERROR` con `details.issues` sanitizadas (ruta/código/mensaje, sin valores recibidos); errores Prisma y desconocidos → 500 `INTERNAL_ERROR` genérico sin stack traces ni detalles internos; rutas `/api/*` no registradas → 404 `NOT_FOUND` uniforme.
- **Body:** `express.json()` con límite de **100 KB**; cuerpos inválidos o excedidos → 400/413 `VALIDATION_ERROR` sin detalles internos.
- **`Idempotency-Key`:** solo por header (nunca en el body), opcional; si está presente debe ser no vacía (tras trim) y ≤128 caracteres — en caso contrario 422 `VALIDATION_ERROR` (`src/lib/http/idempotency-key.ts`).
- **Schemas HTTP estrictos:** los contratos de body/query usan `.strict()` y son más estrechos que los schemas de servicio — rechazan `taxRateBps`, `parseSource`, estados internos, `number`, claves de idempotencia en el body y cualquier campo no declarado. Viven en `src/features/<feature>/http.schemas.ts`.
- **DTOs/serializadores:** `src/features/<feature>/http.dto.ts` proyectan solo los campos del contrato; nunca exponen `textHash`, `idempotencyKey`, `parseSource`, `parsedPayload`, `customerId`, `taxRateBps`, `signatureHash`, `confirmationRequestHash`, `confirmationIdempotencyKey`, `clientRequestKey`, `requestHash` ni `responsePayload` crudo.
- **Paginación MVP:** `{items, limit, offset}` con `limit` por defecto 50 (máx. 100) y `offset` ≥ 0; orden determinista por fecha descendente con desempate por `id` (`src/lib/http/pagination.ts`).
- **Concurrencia:** toda mutación de factura exige `expectedVersion` (lock optimista); conflicto → 409 `VERSION_CONFLICT`.
- **`taxRateBps` no se acepta del cliente:** es un parámetro interno del servidor (snapshot); la capa HTTP fijará siempre 1800 bps (18 %) al crear/actualizar, sin exponer el campo en ningún contrato.
- **Texto libre = dato:** `rawText` nunca se interpreta como instrucción del sistema (prompt injection): entra al parser y sale como campos estructurados validados, o queda en auditoría si es ambiguo/seguro-bloqueado.

## Las tres idempotencias en HTTP

| Operación | Header `Idempotency-Key` | Clave **externa** (interna al envío) | Replay misma solicitud HTTP |
|---|---|---|---|
| `POST /api/v1/orders` | **Opcional** en el contrato (el cliente web siempre la envía) → `Order.idempotencyKey`, único **global** para este endpoint | — | Devuelve la misma orden (200). Misma clave + `rawText` distinto (`textHash` ≠) → 409 `IDEMPOTENCY_KEY_REUSED`. Sin clave: no hay deduplicación HTTP (cada llamada crea una orden). |
| `POST /api/v1/invoices/:id/confirm` | Sí → `confirmationIdempotencyKey` + `confirmationRequestHash` | — | Devuelve la factura ya confirmada, sin nuevo número. Misma clave + hash distinto → 409 `IDEMPOTENCY_KEY_REUSED`. |
| `POST /api/v1/invoices/:id/submit` | **Opcional** en el contrato (el cliente web siempre envía una nueva por acción) → `ExternalAttempt.clientRequestKey`, único **por factura** | Generada por el servidor (`ext_<nº>_op<n>`): **estable en reintentos** de la misma operación; nueva tras corrección | Devuelve el intento existente (200, con precedencia sobre las guardas de estado). Misma clave en esta factura + distinto payload → 409. Un reintento *deliberado* usa clave HTTP nueva pero la **misma clave externa**. Sin clave HTTP: cada llamada es independiente y protege solo la clave externa. |

**Obligatoriedad de las claves HTTP:** el contrato las acepta opcionales — el servidor nunca inventa la clave del cliente y, sin header, persiste `NULL` sin deduplicación HTTP (quedan las guardas de negocio). El cliente web las envía siempre (UUID nuevo por acción intencional): con header presente se validan (no vacías, máx. 128 caracteres) y se hacen cumplir en su alcance — global por endpoint en `POST /api/v1/orders`, por factura en `submit`. Detalle y precedencia de replay en database-design §6.1 y §6.3.

## Endpoints

### `POST /api/v1/orders`
```json
// Headers: Idempotency-Key: <uuid> (opcional en el contrato; el cliente web siempre lo envía)
// Body:
{ "rawText": "Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una y 1 mesa a RD$4,000, más ITBIS." }
```
`201` (primera vez) / `200` (replay HTTP):
```json
{
  "order": { "id": "…", "status": "DRAFT_CREATED", "warnings": [], "clarificationNote": null },
  "invoice": { "id": "…", "status": "DRAFT", "number": null,
               "customerNameSnapshot": "Muebles Sol", "taxMode": "EXCLUDED",
               "subtotalCents": 700000, "itbisCents": 126000, "totalCents": 826000, "version": 1,
               "lines": [ { "id": "…", "description": "sillas", "quantity": 2,
                            "unitPriceCents": 150000, "discountBps": 0, "lineTotalCents": 300000, "sortOrder": 0 } /* … */ ] }
}
```
Sin factura si la orden queda `NEEDS_CLARIFICATION` (con `clarificationNote` pregunta) o `BLOCKED_UNSAFE` (con advertencia `UNSAFE_INSTRUCTION_IGNORED`): respuesta `201` con `"invoice": null`. El texto aclarado se envía como **orden nueva**; el `rawText` original nunca se modifica. `422 VALIDATION_ERROR` si el texto es vacío/excesivo o un monto es irreparablemente ambiguo (ver normalizador en database-design §8; los importes con punto + 3 dígitos se parsean como miles con advertencia `AMBIGUOUS_AMOUNT` visible en el borrador, mientras que la coma de miles convencional RD$ no genera advertencia).

**Implementado (B6.2):** el body HTTP solo admite `{rawText}` (`.strict()`); `parseSource` se fuerza a `SIMULATED` en servidor. La respuesta es `{order, invoice|null}` con `order` resumido (`id`, `status`, `warnings`, `clarificationNote`, `createdAt`) e `invoice` con líneas cuando existe (`DRAFT_CREATED`); `201` al crear, `200` en replay.

### `GET /api/v1/orders/:id` y `GET /api/v1/orders?status=`
Orden completa: `rawText`, `status`, `warnings`, `clarificationNote`, `invoiceId` si existe. 404 si no existe.

**Implementado (B6.2):** ambas devuelven `{order, invoice|null}`; el detalle incluye `rawText` e `invoiceId` y la factura va como resumen. El listado pagina con `{items, limit, offset}` (`limit` def. 50, máx. 100) filtrable por `status` del enum `OrderStatus`, orden `createdAt` desc + `id` desc.

### `GET /api/v1/invoices?status=&limit=` / `GET /api/v1/invoices/:id`
Lista resumida (id, number, cliente snapshot, totales, status, versión) / detalle con líneas, `confirmationCode`, `lastRejectionReason`, `confirmedAt`, advertencia de posible duplicado calculada (`possibleDuplicateOf: [{id, number, confirmedAt}]`, informativa) e historial resumido de intentos. 404 si no existe.

**Implementado (B6.3):** el listado devuelve `{items, limit, offset}` con resúmenes (sin líneas ni campos internos) filtrables por `InvoiceStatus`. El detalle devuelve `{invoice, possibleDuplicateOf, attempts}`: `invoice` con líneas y veredictos (`confirmationCode`, `lastRejectionReason`, `duplicateAcknowledged`), `possibleDuplicateOf` informativo (solo si la factura tiene `signatureHash`, es decir, fue confirmada) y `attempts` en orden cronológico. `GET …/submissions` devuelve `{items:[…]}` con el mismo `serializeAttempt` del contrato de submit, sin `clientRequestKey`/`requestHash`/`responsePayload`.

### `PATCH /api/v1/invoices/:id` (editar borrador o corregir rechazada)
```json
{ "expectedVersion": 3, "customerName": "Ferretería Luna", "taxMode": "EXCLUDED",
  "lines": [ { "id": "…(opcional)", "description": "…", "quantity": 2,
               "unitPriceCents": 150000, "discountBps": 0, "sortOrder": 0 } ] }
```
- Permitido **solo** en `DRAFT` o `REJECTED`. En `CONFIRMED`/`SUBMISSION_UNCERTAIN` → 409 `NOT_EDITABLE`; en `ACCEPTED` → 409 `IMMUTABLE`.
- **Serialización con envíos:** PATCH toma el mismo bloqueo de fila (`SELECT … FOR UPDATE`) que `submit`; si existe un intento `PENDING` para la factura → 409 `SUBMISSION_IN_PROGRESS` (precedencia: tras `NOT_EDITABLE`, antes de `VERSION_CONFLICT`). Un envío en vuelo nunca ve su payload invalidado por una edición concurrente.
- **Cliente atómico:** en una tx se hace *find-or-create* por nombre normalizado y se fijan `customerId` + `customerNameSnapshot` (nombre canónico de la fila `Customer`) a la vez que líneas, totales recalculados en servidor y `version++`. Nunca snapshot de un cliente con `customerId` de otro.
- `200` con la factura actualizada (totales del servidor, no los del cliente). `409 VERSION_CONFLICT` si `expectedVersion` no coincide. `422 VALIDATION_ERROR` (líneas vacías, cantidades ≤ 0, bps fuera de rango, totales desbordados).
- Tras un rechazo, el `number` **no cambia**; el intento rechazado queda intacto en el historial.

**Implementado (B6.3):** el body HTTP es `.strict()` y excluye `taxRateBps` (se conserva el valor interno vigente), `idempotencyKey` y cualquier campo no declarado; la respuesta es `{invoice}` con el detalle completo. Las guardas de B2/B5 (`IMMUTABLE` → `NOT_EDITABLE` → `SUBMISSION_IN_PROGRESS` → `VERSION_CONFLICT`) se conservan intactas.

### `POST /api/v1/invoices/:id/confirm`
```json
// Headers: Idempotency-Key: <uuid>
// Body: { "expectedVersion": 3, "acknowledgeDuplicate": false }
```
`200` factura con `number` asignado (una sola vez), `status: "CONFIRMED"`, `confirmedAt`. Errores:
- `409 POSSIBLE_DUPLICATE` con `details.candidates` si otra factura numerada con la misma firma fue confirmada en los últimos 30 días y `acknowledgeDuplicate` no es `true` — **no consume número**; reenviar con `acknowledgeDuplicate: true` confirma (queda `duplicateAcknowledged=true`). Nunca es un bloqueo definitivo.
- `409 VERSION_CONFLICT`, `409 INVALID_STATE` (no está en `DRAFT` y la clave HTTP no es replay), `422` si el borrador está incompleto (sin líneas o total ≤ 0).
- Replay con la misma clave HTTP y mismo `confirmationRequestHash` → `200` la misma factura; hash distinto → 409 `IDEMPOTENCY_KEY_REUSED`.
- Nota (B4): tras un `REJECTED` corregido con PATCH, la `signatureHash` cambia y el `confirmationRequestHash` almacenado conserva la del contenido original → un replay de la clave de confirmación devuelve `IDEMPOTENCY_KEY_REUSED` (la factura ya no es re-confirmable; semántica aprobada, no un bug).

**Implementado (B6.4):** el header `Idempotency-Key` se mapea a `idempotencyKey` del servicio (alcance global por endpoint); el body `.strict()` solo admite `expectedVersion` y `acknowledgeDuplicate`. La respuesta es siempre `200` —tanto en confirmación nueva como en replay— con `{invoice}` detalle completo (`number`, `status:"CONFIRMED"`, `confirmedAt`, `duplicateAcknowledged`). `POSSIBLE_DUPLICATE` responde 409 con `details.candidates` **sin** persistir la clave ni consumir número/versión: el reintento válido lleva `acknowledgeDuplicate:true` y una **clave HTTP nueva** (mismo `expectedVersion`). Reutilizar la misma clave con `acknowledgeDuplicate` distinto produce `IDEMPOTENCY_KEY_REUSED` porque el flag forma parte del `confirmationRequestHash`.

### `POST /api/v1/invoices/:id/submit` (enviar / reintentar / recuperar)
```json
// Headers: Idempotency-Key: <uuid> (opcional en el contrato; el web envía uno nuevo por cada acción)
// Body: { "expectedVersion": 4 }   // opcional; si viene y no coincide -> 409
```
Comportamiento según estado (concurrencia serializada por la fila de factura con `SELECT … FOR UPDATE`, con re-verificación de `clientRequestKey` dentro de la tx bloqueada; intento `PENDING` persistido **antes** de llamar al simulador, cuya ejecución se serializa además por clave externa — database-design §6.3. Precedencia: 1) replay por `clientRequestKey` existente en esta factura; 2) guardas de estado/concurrencia; 3) procesamiento):

Idempotencia del submit (B5): cada intento guarda `requestHash = SHA-256({invoiceId, expectedVersion})`. Misma factura + misma clave + mismo `requestHash` → replay del intento creado por esa clave (200, sin nuevo envío); misma clave + `requestHash` distinto → 409 `IDEMPOTENCY_KEY_REUSED`; la misma clave en otra factura es una operación independiente (alcance por factura).

Replay en reconciliación sin reenvío (B1): cuando la recuperación de un `PENDING` viejo se resuelve por consulta al ledger **sin crear intento nuevo**, la `clientRequestKey` de esa solicitud se persiste en el intento reconciliado **solo si este no tenía clave propia** (nunca se sobrescribe la del remitente original, que sigue siendo replayable por sí misma). Con ella persistida, el reintento idéntico hace replay del intento reconciliado. Si el intento ya estaba claveado, la clave nueva no se persiste: el replay no aplica a esa solicitud y su reintento obtiene el guardia de estado determinista (`ALREADY_ACCEPTED`/`STATE_UNCERTAIN`), nunca un error de unicidad ni un duplicado.

Contenido divergente durante el envío: PATCH y submit están serializados por el bloqueo de fila, y ambos cierres (envío y reconciliación) **re-verifican el `payloadHash` de la factura** dentro de la tx de cierre. Si el contenido actual difiere del enviado (solo posible burlando la serialización), el intento conserva su **veredicto real de transporte** pero la factura queda `SUBMISSION_UNCERTAIN` con `responseDetail` de divergencia — nunca `ACCEPTED`/`REJECTED` sobre contenido distinto. Desde B6.1 el intento registra además `responsePayload.diverged: true` de forma estructurada (flag consultable, no solo el texto). Es un estado terminal para la automatización (no editable ni re-enviable); la resolución es operativa/manual.

| Estado de la factura | Qué hace |
|---|---|
| `DRAFT` | 409 `NOT_CONFIRMED` (confirmar primero). |
| `CONFIRMED` | Crea operación nueva (`ext_<nº>_op<n+1>`) + intento 1 `PENDING`; llama al simulador; cierra con el veredicto. |
| `SUBMISSION_UNCERTAIN` | **Reintento/recuperación de la operación no resuelta, con la misma clave externa y el mismo payload** (§6.2 de database-design): reconcilia por consulta si el ledger ya tiene resultado (sin reenviar) o reenvía con la misma clave si el simulador nunca la procesó; si el estado es indeterminado, no crea nada y devuelve 409 `STATE_UNCERTAIN` con la factura congelada. |
| `REJECTED` | Exige corrección previa: si el `payloadHash` actual == el de la operación rechazada → 409 `NO_CORRECTION_MADE`. Si cambió → operación **nueva** (clave nueva), intento 1 de esa operación. |
| `ACCEPTED` | Sin envíos nuevos: replay con la misma clave HTTP devuelve el intento aceptado (200); clave distinta → 409 `ALREADY_ACCEPTED` (incluye `confirmationCode` vigente). |
| (cualquiera) con `PENDING` fresco | 409 `SUBMISSION_IN_PROGRESS`. Con `PENDING` viejo → ruta de recuperación anterior. |

`201` primera creación del intento / `200` replay HTTP:
```json
{ "attempt": { "id": "…", "externalIdempotencyKey": "ext_0003_op1", "attemptNumber": 2,
               "status": "ACCEPTED", "confirmationCode": "SIM-0003-op1",
               "rejectionReason": null, "responseDetail": "Replay del registro del simulador (ya procesada)",
               "replayedByExternalService": true, "sentAt": "…", "respondedAt": "…" },
  "invoiceStatus": "ACCEPTED" }
```
Los resultados `REJECTED`/`NO_RESPONSE` también responden `201` con su `attempt.status` y `rejectionReason`/`responseDetail` (son resultados de negocio, informados al usuario, no errores HTTP). El `payloadHash` de un reintento debe igualar el de su operación; si no → 409 `EXTERNAL_KEY_PAYLOAD_CONFLICT` sin llamar al simulador.

**Implementado (B6.4):** el header `Idempotency-Key` se mapea a `clientRequestKey` del servicio (**alcance por factura**, a diferencia de confirmación donde es global); sin header no hay deduplicación HTTP — cada solicitud llega al servicio y la protege la clave externa y las guardas de estado. La respuesta es `{attempt, invoiceStatus}` —no la factura completa— con `attempt` serializado por `serializeAttempt` (`201` creación, `200` replay). La recuperación de `SUBMISSION_UNCERTAIN` (último intento `NO_RESPONSE`) crea un intento nuevo con la **misma clave externa**: el ledger responde `replayedByExternalService:true` sin reprocesar. Diferencias clave vs. confirmación: aquí el replay devuelve el intento almacenado aunque la factura haya cambiado de estado después, y la clave es por factura (la misma clave en otra factura es una operación independiente).

### `GET /api/v1/invoices/:id/submissions`
Historial completo ordenado por `sentAt`: cada intento con `id`, `externalIdempotencyKey`, `attemptNumber`, `status`, `payloadHash`, códigos/motivos, `sentAt/respondedAt`. Intentos de una misma operación comparten clave externa; una corrección post-rechazo muestra clave nueva. **Implementado (B6.3)** como `{items:[…]}` en orden cronológico (`sentAt` asc).

## Catálogo de códigos de error

| Código | HTTP | Significado |
|---|---|---|
| `VALIDATION_ERROR` | 422 | Payload inválido (Zod), montos irreparables o desbordados. |
| `NOT_FOUND` | 404 | Orden/factura inexistente. |
| `ORDER_WITHOUT_INVOICE` | 409 | La orden existe pero no tiene factura asociada (añadido al catálogo público en B6.1). |
| `VERSION_CONFLICT` | 409 | `expectedVersion` vencida (alguien más modificó). |
| `INVALID_STATE` | 409 | La acción no aplica al estado actual (p. ej. reconfirmar). |
| `NOT_EDITABLE` | 409 | PATCH sobre factura `CONFIRMED`/`SUBMISSION_UNCERTAIN`. |
| `IMMUTABLE` | 409 | PATCH sobre factura `ACCEPTED`. |
| `POSSIBLE_DUPLICATE` | 409 | Advertencia de duplicado (firma igual ≤30 días) sin reconocimiento; no bloquea si se reconoce. |
| `IDEMPOTENCY_KEY_REUSED` | 409 | Misma clave HTTP con payload distinto. |
| `NOT_CONFIRMED` | 409 | Submit sobre borrador sin número. |
| `SUBMISSION_IN_PROGRESS` | 409 | Ya hay un intento `PENDING` fresco para esta factura. |
| `ALREADY_ACCEPTED` | 409 | Submit nuevo sobre factura aceptada (detalles incluyen `confirmationCode`). |
| `NO_CORRECTION_MADE` | 409 | Resubmit tras rechazo sin cambios en el payload. |
| `EXTERNAL_KEY_PAYLOAD_CONFLICT` | 409 | La clave externa ya se usó con otro contenido. |
| `STATE_UNCERTAIN` | 409 | Recuperación indeterminada: factura congelada, reintentar conciliación después. |
