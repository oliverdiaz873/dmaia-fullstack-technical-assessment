# Registro de mandatos al asistente de IA

> Resumen de las instrucciones relevantes enviadas a OpenCode durante el desarrollo. Se actualizará en cada etapa.

## 2026-12-31 — Auditoría de solo lectura (previa)

- Inspeccionar el proyecto y los documentos de `docs/` sin crear, editar, eliminar ni instalar nada.
- Entregar informe breve: estado, documentos, tecnologías, riesgos y recomendaciones. Esperar aprobación.

Resultado: se localizaron los dos documentos originales (PDF de la prueba y Excel del set de pruebas) en la carpeta `docs/` del proyecto, sin código previo.

## 2026-12-31 — Etapa 1: Inicialización del proyecto

- Trabajar exclusivamente en `dmaia-fullstack-technical-assessment`; documentos originales intactos.
- Stack: React + TypeScript + Vite + Tailwind CSS; Node + Express + TypeScript + Zod; PostgreSQL + Prisma; Vitest + Playwright; npm workspaces.
- Arquitectura monorepo con feature-based architecture en frontend y backend; contratos compartidos en `packages/shared`.
- Preparar estructura documental, configuraciones, scripts y verificación.
- **Sin** funcionalidades de negocio, sin SQLite, sin Docker como requisito, sin repositorio remoto ni publicación, sin claves.
- No mover ni duplicar los documentos originales; conservar sus nombres reales.
- Informe final y espera de aprobación antes del diseño de BD y el desarrollo funcional.

## 2026-12-31 — Etapa 2: Diseño de datos y contratos (solo análisis)

- Diseñar la BD PostgreSQL/Prisma y los contratos API sin implementar funcionalidades: pedidos y borradores, clientes y líneas, dinero en centavos con ITBIS del 18 %, numeración consecutiva y estados, servicio externo simulado (aceptada/rechazada/sin respuesta), historial de intentos, reintentos idempotentes, corrección de rechazadas conservando el número, protección ante doble confirmación/concurrencia y tratamiento de pedidos ambiguos o maliciosos.
- Reglas: sin `float` para dinero; distinguir estado de factura vs. estado de intento; idempotencia técnica ≠ advertencia de posible duplicado; no inventar requisitos fiscales ajenos al enunciado.

## 2026-12-31 — Etapas 2.1 y 2.2: refinamiento del diseño

- Resolver la idempotencia del servicio externo ante respuesta perdida (misma clave externa en reintentos, replay sin reprocesar, conflicto si cambia el payload, operación nueva tras corregir una rechazada) y distinguir identificador de intento, clave externa y clave HTTP.
- Definir la recuperación segura de intentos `PENDING` abandonados (consultar el ledger del simulador antes de reenviar; si es indeterminado, congelar sin asumir).
- Precisar la consistencia de cliente en `PATCH` (id + snapshot atómicos), la numeración al confirmar (una sola vez, conservada en correcciones/reintentos) y aprobar las decisiones de dominio del MVP (cantidad entera positiva, descuento por línea en bps, ITBIS por factura en enteros, duplicados a 30 días con reconocimiento, `Customer` mínima + snapshot, aclaración = orden nueva, simulador determinista sin DGII real, envío sincrónico con persistencia previa, sin borrado de facturas).
- Refinar el caso descubierto de formatos numéricos dominicanos: normalizador a centavos enteros sin `parseFloat`, con advertencia o aclaración ante ambigüedad, nunca silencio.
- Definir obligatoriedad/alcance de las claves HTTP (`Order.idempotencyKey` global por endpoint; `clientRequestKey` por factura; opcionales en el contrato, exigidas por disciplina del cliente web), validar la sintaxis del esquema con Prisma 6.19.3 y especificar la garantía de concurrencia del simulador ante una misma clave externa simultánea (mutex por clave + ledger con PK única).

## 2026-12-31 — Etapa 3 y 3.1: persistencia

- Trasladar el esquema aprobado a `schema.prisma`, validarlo (Prisma 6.19.3), verificar la conexión con PostgreSQL local **sin tocar bases ajenas**, crear la migración inicial, implementar el seed idempotente del `InvoiceCounter` y añadir pruebas de persistencia (relaciones, únicos, transacciones/rollback).
- Detenerse si la conexión exigiera acciones destructivas: verificado que no había credenciales locales utilizables (SCRam sin contraseña, sin `pgpass`), así que la migración se generó offline y quedó sin aplicar en local.
- Incorporar las restricciones CHECK monetarias al SQL de la migración (importes no negativos y `total = subtotal + itbis`, cantidades positivas, descuentos 0–10000 bps, intentos positivos, contador/versión >= 1) tras comprobar que Prisma 6.19.3 no soporta `@@check` nativo.

## 2026-12-31 — Publicación en GitHub, CI y PR #1

- Preparar el repo público excluyendo los documentos originales del historial (reescritura del commit inicial con email *noreply* de la cuenta) conservándolos solo en local.
- Crear `.github/workflows/ci.yml` (jobs `verify` e `integration` con PostgreSQL temporal), separar `test:unit`/`test:integration` y proteger `main` (PR obligatorio + checks de CI).
- Flujo aplicado: creación del repo público, push de `main` y de la rama, PR #1 (merge commit, no squash), arreglo de CI (`typecheck` construyendo antes `@dmaia/shared`) y borrado de la rama remota tras fusionar.

## 2026-12-31 — Auditoría pre-Etapa 4 e higiene documental

- Auditar de solo lectura el repositorio completo (Git/CI, arquitectura, Prisma/migración/CHECKs, API, facturación, idempotencia/concurrencia, seguridad, frontend, pruebas y documentación) distinguiendo lo verificado, las inconsistencias y lo pendiente de la Etapa 4.
- Aplicar solo correcciones de higiene: `.gitattributes` (`* text=auto eol=lf`), banners de estado desactualizados en `system-overview.md`, `database-design.md` y `ai-usage.md`, ruta relativa en este registro y este epígrafe. Sin cambios de código, esquema, migraciones ni reglas de negocio.

## 2026-12-31 — Etapa 4 · B0–B2: entorno local, motor monetario y persistencia funcional

- B0: configurar la PostgreSQL local (`dmaia_facturacion`) sin exponer credenciales, aplicar la migración y el seed, y dejar la suite de persistencia en verde en local (incl. el arreglo de aserciones `P2003`/`23001` para `Restrict`, commiteado aparte).
- B1: motor monetario en `packages/shared` (normalizador RD$ a centavos sin `parseFloat`, cálculo ITBIS `EXCLUDED`/`INCLUDED` con BigInt y redondeo half-up, validación Zod) con pruebas deterministas de los casos 1, 2, 5, 6 y 7 y de formatos/límites/redondeos.
- B2: persistencia de pedidos, clientes y borradores (repositorios + servicios, totales solo-servidor con B1, `PATCH` transaccional con lock optimista y guardas por estado, errores de dominio con los códigos del catálogo de API) y su suite de integración ampliando `persistence.test.ts` (D2); clientes en `features/customers/` (D3); órdenes nacen `DRAFT_CREATED` (D5).
- Mantener *merge commits* como práctica real de fusión y reflejarla en la documentación (D6); ramas de trabajo por PR sin fusionar por el asistente.

## 2026-12-31 — Revisión independiente del PR #4 y correcciones (H1/M1)

- H1: reintento de la transacción completa (una vez) ante la carrera de unicidad del cliente en `createDraft` y `patchInvoice`, identificado por el target `normalizedName` (nunca cualquier `P2002`); el reintento de PATCH relee la versión y devuelve `VERSION_CONFLICT` si perdió. Pruebas de concurrencia a nivel servicio (mismo cliente nuevo en altas y en PATCH).
- M1: `sortOrder` únicos tras aplicar defaults, como error de validación controlado (Zod), en alta y PATCH.
- M2/M3/L2 documentados: `taxRateBps` interno (B6 fijará 1800 bps sin exponerlo), replay de órdenes comparado por texto normalizado, y precedencia de guardas `IMMUTABLE → NOT_EDITABLE → VERSION_CONFLICT`.

## 2026-12-31 — Etapa 4 · B3.1: parser determinista puro

- Implementar solo el parser en `features/ai-parser/` (sin persistencia, endpoints, Prisma ni frontend): detección acotada de instrucciones maliciosas con falsos positivos benignos cubiertos por pruebas, extracción de cliente/productos/cantidades/precios/descuento/modalidad de ITBIS reutilizando el normalizador B1, y derivación a `needs_clarification` ante cualquier dato faltante, importe inválido o formato no reconocido — nunca inventar datos ni obedecer el texto como instrucción.
- Pruebas unitarias de los 8 casos del Excel (textos exactos), variantes de inyección, falsos positivos benignos y formatos RD$.

## 2026-12-31 — Etapa 4 · B3.2 y B3.3: orquestación y endurecimiento

- B3.2: `features/orders/orders.service.ts` (`submitOrder`) conecta el parser puro con la persistencia B2 sin endpoints: `complete` ⇒ orden `DRAFT_CREATED` + cliente + factura `DRAFT` + líneas en una sola transacción (totales B1, 1800 bps fijos); `needs_clarification`/`blocked_unsafe`/`parse_failed` ⇒ orden con `parsedPayload`, `warnings` y `clarificationNote`, sin cliente ni factura. Replay por clave + `textHash` igual ⇒ outcome persistido (incluidos los estados sin factura); texto distinto ⇒ `IDEMPOTENCY_KEY_REUSED`; la carrera concurrente la resuelve el `@unique` (el perdedor relee la ganadora). `createDraft` sobre orden sin factura ahora lanza el error tipado `ORDER_WITHOUT_INVOICE` (antes `Error` genérico); `toLineData` y `withCustomerUniqueRetry` se exportan de `invoices.service` para reutilizarlos.
- Decisiones: `parse_failed` cubre tanto excepciones del parser como salidas que violan el contrato de persistencia (p. ej. cantidad > `MAX_QUANTITY`), detectadas validando los totales B1 **antes** de abrir la transacción; `parseSource` por defecto `SIMULATED`; `clarificationNote` = preguntas unidas para aclaraciones y nota genérica para `PARSE_FAILED` (el detalle queda en `parsedPayload`/logs, no se persisten trazas de error internas).
- B3.3: endurecimiento acotado del parser sin cambiar sus límites — lookahead de cliente con frontera `RD$` (el importe ya no se absorbe en el nombre), `:`/`.` final en nombres de cliente, patrones de inyección ampliados a «todas las/cualquier instrucción» e «instrucciones» sin posesivo (dirección segura: bloquea ante la duda); el texto residual tras el último importe se sigue ignorando de forma determinista (limitación documentada, no altera montos).
- Pruebas: 11 unitarias nuevas del parser (cliente junto a importes, calificadores «la hora»/«por hora», variantes de inyección y falsos positivos) y 13 de integración nuevas (`orders.service.test.ts`: estados, payload, replay completo/sin factura/bloqueado, conflicto de clave, concurrencia de aclaraciones/bloqueos/completos con una sola orden, `ORDER_WITHOUT_INVOICE`, atomicidad y regresión de los 8 casos del Excel vía el caso completo).

## 2026-12-31 — Etapa 4 · B4: confirmación de facturas y numeración consecutiva

- Diseñar primero con auditoría de solo lectura (contador, servicios B2/B3, estados, transacciones, concurrencia, inmutabilidad, tests) y propuesta aprobada con dos correcciones: (1) dentro de la tx se incrementa `InvoiceCounter` **antes** de buscar duplicados, de modo que las confirmaciones concurrentes se serializan en la fila única y el rollback revierte el incremento (sin huecos ni números consumidos por `POSSIBLE_DUPLICATE`/`VERSION_CONFLICT`); (2) `invoiceId` entra en `confirmationRequestHash` más un backstop por `confirmationIdempotencyKey @unique`, garantizando que una clave jamás reproduzca el resultado de otra factura.
- Implementar `features/invoices/confirm.service.ts` (`confirmInvoice`): una sola tx con guardas `DRAFT` → versión → completitud (`totalCents>0` y líneas) → incremento del contador → búsqueda de duplicados por `signatureHash` en ventana de 30 días (excluye la propia factura y exige `number` no nulo) → update condicional `id+version+status` a `CONFIRMED` con `number`, `confirmedAt`, claves de idempotencia, `duplicateAcknowledged` y `version++`. Precedencia: replay → `INVALID_STATE` → `VERSION_CONFLICT` → `VALIDATION_ERROR` → `POSSIBLE_DUPLICATE`. Errores nuevos en `errors.ts`: `InvalidStateError` (`INVALID_STATE`), `PossibleDuplicateError` (`POSSIBLE_DUPLICATE` con `details.candidates`), `ValidationError` de dominio (`VALIDATION_ERROR`, 422) y `details` opcional en `DomainError`.
- `invoices.signature.ts` (nuevo, puro): `signatureHash` = SHA-256 canónico sobre `normalizedName` del cliente + `taxMode` + `totalCents` + líneas ordenadas por `sortOrder`. `patchInvoice` lo **recalcula** en facturas numeradas (`REJECTED` conserva su número pero la firma refleja el contenido corregido, diseño §12.7); en `DRAFT` queda `null` hasta confirmar.
- Detalle de carrera resuelto en pruebas: el perdedor de una confirmación concurrente puede leer la factura ya `CONFIRMED` y lanzar `InvalidStateError` antes del update condicional; la resolución post-carrera por clave cubre también ese caso (replay si clave+hash coinciden, `IDEMPOTENCY_KEY_REUSED` si no, error original si la clave no existe).
- `vitest.config.ts`: `fileParallelism: false` — las suites de integración comparten una sola PostgreSQL y el contador global; la serialización hace deterministas las aserciones de numeración consecutiva y de no-consumo.
- Pruebas: 14 de integración nuevas (`confirm.service.test.ts`): confirmación con número/`confirmedAt`/firma/`version++`, consecutividad, `INVALID_STATE`, `VERSION_CONFLICT`, `VALIDATION_ERROR` en borrador a total 0, replay sin consumir número, `IDEMPOTENCY_KEY_REUSED` (payload distinto y **misma clave en otra factura**), `POSSIBLE_DUPLICATE` con `details.candidates` y reintento con la **misma clave** + `acknowledgeDuplicate` (el intento fallido no persiste la clave), no-duplicado con contenido distinto, concurrencia (misma factura+clave ⇒ un confirm + un replay; facturas distintas ⇒ números consecutivos únicos; **idénticas concurrentes ⇒ una confirma y la otra `POSSIBLE_DUPLICATE`**, verificado por el orden contador→duplicados), y recálculo de `signatureHash` en PATCH de factura `REJECTED` conservando el número.

## Pendiente

- Registrar aquí los mandatos de la Etapa 4 en adelante (B5: rechazo del servicio simulado; despliegue y video de entrega).

## 2026-12-31 — Etapa 4 · B4 correcciones (L1–L4) y B5: envío al servicio externo simulado

- Correcciones B4 (auditoría del PR #7): (L1) `database-design.md` sincronizado con el orden real — incremento del `InvoiceCounter` antes de la búsqueda de duplicados — e `invoiceId` incluido en la definición de `confirmationRequestHash`; (L2) 4 pruebas nuevas: ventana de 30 días de duplicados (`confirmedAt` a −31d no flaggea), duplicado detectado tras corregir una factura `REJECTED` (la firma recalculada participa), carrera `P2002` por misma clave en facturas distintas concurrentes (un éxito + `IDEMPOTENCY_KEY_REUSED`) y `acknowledgeDuplicate:true` sin candidatos reales; (L3) `InvoiceCounterNotInitializedError` tipado en lugar del `Error` genérico del `P2025` del contador, con prueba que borra/restaura la fila sin alterar la BD; (L4) nota en `api-design.md` documentando que el replay de confirmación tras `REJECTED`+PATCH devuelve `IDEMPOTENCY_KEY_REUSED` (semántica aprobada). L5 fuera de alcance.
- B5 diseño aprobado tras auditoría de solo lectura y dos rondas de ajustes: (1) `payloadHash` excluye `version` — representa solo el contenido externo; un PATCH sin cambios no simula corrección (`NO_CORRECTION_MADE`); (2) idempotencia de `clientRequestKey` con nuevo campo `requestHash = SHA-256({invoiceId, expectedVersion})` persistido por intento (migración `add_attempt_request_hash`): misma factura+clave+mismo hash ⇒ replay; clave+hash distinto ⇒ `IDEMPOTENCY_KEY_REUSED`; misma clave en otra factura ⇒ operación independiente; (3) recuperación de `PENDING` endurecida: nunca cerrar un intento potencialmente activo — fresco (`<60s`) ⇒ `SUBMISSION_IN_PROGRESS`; viejo ⇒ reconciliar por `consultOperation` sin reenviar si el ledger tiene outcome (cierre a veredicto con `responseDetail` «Reconciliado por consulta»), `ABANDONED`+nuevo intento con **exactamente la misma** `externalIdempotencyKey` si el ledger no conoce la clave, `STATE_UNCERTAIN` si indeterminado.
- Implementación: `features/external-integration/simulator.ts` — `evaluateScenario` pura (Colmado Brisa `_op1` procesa `ACCEPTED` pero pierde la respuesta; descripción de servicio genérica ⇒ `REJECTED` «Falta describir el servicio»), ledger `SimulatedExternalOperation` (PK = `externalIdempotencyKey`, única fuente de verdad multi-instancia), mutex por clave como optimización, backstop `P2002`⇒releer fila ganadora (replay/conflicto), `consultOperation` para reconciliación y `confirmationCode = SIM-<nº>-op<N>` derivado de la clave.
- `features/invoices/submission.service.ts` — `submitInvoice` en 3 fases: tx corta con `SELECT … FOR UPDATE` sobre la fila de la factura (serializa submits; re-verifica `clientRequestKey`+`requestHash` dentro del lock — replay o `IDEMPOTENCY_KEY_REUSED` — y `PENDING` fresco) → llamada al simulador **fuera** de tx → tx de cierre condicional (`updateMany` por `id+status=PENDING`) con espejos en factura (`ACCEPTED`⇒`confirmationCode`+`ACCEPTED`; `REJECTED`⇒`lastRejectionReason`; `NO_RESPONSE`⇒`SUBMISSION_UNCERTAIN`); `count=0` ⇒ releer estado real (carrera de recuperación). `number` nunca se toca. Plan interno transporta el payload construido dentro de la tx bloqueada (consistencia payloadHash↔envío).
- Errores nuevos en `errors.ts`: `NotConfirmedError`, `SubmissionInProgressError`, `AlreadyAcceptedError` (`details.confirmationCode`), `NoCorrectionMadeError`, `ExternalKeyPayloadConflictError`, `StateUncertainError`. Helpers de intentos en `invoices.repository.ts`; `submitInvoiceInputSchema` en `schemas.ts`; `invoice-payload.ts` construye el payload canónico `{number, customerNameSnapshot, taxMode, taxRateBps, lines[sortOrder], totales}` sin `version`.
- Pruebas: 7 unitarias del simulador (escenarios, replay, conflicto, mutex, consult) + 14 de integración (`submission.service.test.ts`): aceptación directa, casos 5 y 6 del Excel completos (Colmado Brisa NO_RESPONSE→UNCERTAIN→reintento misma clave→replay ACCEPTED con mismo código; Taller Mota rechazo→`NO_CORRECTION_MADE`→PATCH→op2 aceptada conservando número), `NOT_CONFIRMED`/`ALREADY_ACCEPTED`/`SUBMISSION_IN_PROGRESS`, replay/conflicto de `clientRequestKey` (mismo hash, `expectedVersion` distinto ⇒ `IDEMPOTENCY_KEY_REUSED`, misma clave en dos facturas ⇒ intentos independientes), `PENDING` viejo reconciliado sin reenvío y `PENDING` desconocido ⇒ `ABANDONED`+reenvío misma clave, y concurrencia de submits.
- Aislamiento de tests: el ledger del simulador se limpia por prefijo `ext_` en `beforeAll`/`afterAll` de la suite (las claves derivan del número de factura y el contador se restaura entre archivos → las filas residuales de ejecuciones previas producían `EXTERNAL_KEY_PAYLOAD_CONFLICT`).

## 2026-12-31 — Correcciones post-auditoría del PR #8 (M1, B1, B2, B3)

- Auditoría independiente del PR #8: APROBADO CON OBSERVACIONES — un medio (M1) y cuatro bajos (B1–B4, B5/B6 cosméticos fuera de alcance). Se corrigieron M1–B3 con diseño aprobado en dos rondas.
- M1: `patchInvoice` toma el mismo `SELECT … FOR UPDATE` de fila que `submitInvoice` y rechaza ediciones con intento `PENDING` (`SUBMISSION_IN_PROGRESS`, precedencia tras `NOT_EDITABLE`); `closeSubmission` y la reconciliación recalculan el `payloadHash` de la factura dentro de la tx de cierre — divergencia ⇒ intento con veredicto real de transporte pero factura `SUBMISSION_UNCERTAIN` (resolución operativa/manual), nunca `ACCEPTED`/`REJECTED` sobre contenido distinto.
- B1: la reconciliación sin reenvío persiste `clientRequestKey`+`requestHash` en el intento reconciliado solo si este no tenía clave propia (nunca sobrescribe la del remitente original); el reintento idéntico hace replay, y si otro envío ganó la carrera con `requestHash` distinto → `IDEMPOTENCY_KEY_REUSED`. Documentado en api-design §submit.
- B2: `updateInvoiceSubmissionMirrors` acepta `bumpVersion` (default true); la congelación de tx1 usa `false` y el desenlace (veredicto, reenvío o bump compensatorio de `STATE_UNCERTAIN`) aplica el único `version++` por mutación lógica. Replay/409s no incrementan.
- B3: si `closeSubmission` pierde la carrera (`AttemptAlreadyClosedError`), devuelve el intento vigente más reciente de la factura en lugar del `ABANDONED`.
- Pruebas: 9 regresiones nuevas en `submission.service.test.ts` (PATCH vs PENDING, divergencia de payload con escritura directa, PATCH previo coherente, replay/conflicto de clave en reconciliación, versionado +1 en los tres desenlaces, carrera de cierre con intento vigente) — suite de 23 tests, integración total 83/83.

## 2026-12-31 — Etapa 5 · B6.1: fundación HTTP y correcciones L1–L4 de B5

- Auditoría previa de solo lectura del estado post-merge del PR #8 (`main@6e354ae`, CI verde): inventario de servicios reutilizables (`submitOrder`, `createDraft`, `patchInvoice`, `confirmInvoice`, `submitInvoice`), gaps de lectura (listados, intentos por factura, `possibleDuplicateOf`) y propuesta de contratos `/api/v1` con mapeo de errores y reglas de exposición aprobada por el usuario.
- Fundación HTTP feature-based (adaptada a `src/lib/http/`, convención existente): `error-handler.ts` (DomainError→catálogo HTTP — `NOT_FOUND`→404, `VALIDATION_ERROR`→422, `INTERNAL_ERROR`→500, resto→409 incluido `ORDER_WITHOUT_INVOICE` nuevo en el catálogo público; `ZodError`→422 con issues sanitizadas; Prisma/desconocidos→500 genérico sin stack; body-parser→400/413), `idempotency-key.ts` (solo header, opcional, ≤128 chars) y `pagination.ts` (`{items, limit=50 máx 100, offset}`); `app.ts` con `express.json({limit:"100kb"})`, 404 uniforme en `/api/*` y el error handler. Sin endpoints de negocio (B6.2–B6.4).
- Schemas HTTP estrictos por feature (`http.schemas.ts`): `.strict()` rechaza `taxRateBps`, `parseSource`, estados, `number`, claves de idempotencia en body y cualquier campo no declarado; DTOs (`http.dto.ts`) que nunca exponen `textHash`, `idempotencyKey`, `parseSource`, `parsedPayload`, `customerId`, `taxRateBps`, `signatureHash`, `confirmationRequestHash`, `confirmationIdempotencyKey`, `clientRequestKey`, `requestHash` ni `responsePayload` crudo (`replayedByExternalService` se deriva de él sin exponerlo).
- Helpers de lectura: `listOrdersByStatus`/`findOrderWithInvoice` (orders), `listInvoices` (resumen sin líneas ni internos, filtro por estado) y `listAttemptsByInvoice` (cronológico) en repositorios; `listOrders`/`getOrderDetail` y `listInvoices`/`getInvoiceDetail` (líneas + `possibleDuplicateOf` informativo solo con firma + historial de intentos, sin N+1) en servicios.
- Correcciones de la auditoría final del PR #8: L1 (`requestHash` también verificado en el catch de `resendAbandonedOperation`), L2 (backstop `P2002`→replay/`IDEMPOTENCY_KEY_REUSED` en `createPendingAttempt` del reenvío) y L3 (`responsePayload.diverged: true` estructurado en ambos cierres: envío y reconciliación).
- Pruebas: 22 unitarias nuevas (error-handler, Idempotency-Key, paginación, schemas estrictos, DTOs) + 7 de integración (reads de órdenes/facturas e intentos, `possibleDuplicateOf` con facturas gemelas) + 4 regresiones L1–L4 (divergencia en reconciliación con flag estructurado, carrera L1→`IDEMPOTENCY_KEY_REUSED`, backstop P2002→replay y →`IDEMPOTENCY_KEY_REUSED`). `test:unit` ampliado a `src/lib` y los tests HTTP de features.
