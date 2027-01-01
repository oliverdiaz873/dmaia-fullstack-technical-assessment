# Diseño de base de datos (PostgreSQL + Prisma) — Etapa 2.1

> **Estado: DISEÑO DEFINITIVO (Etapa 2.1) — IMPLEMENTADO en la Etapa 3.**
> El esquema de §10 ya es el real en `apps/api/prisma/schema.prisma` (7 modelos) y existe la migración inicial `20261231150747_init` con las restricciones CHECK, generada offline y **aplicada solo en la PostgreSQL efímera de CI**; en local sigue pendiente de aplicar por falta de credenciales en el entorno. Este diseño reemplaza el informe de análisis de la Etapa 2 e incorpora las decisiones aprobadas y los refinamientos de idempotencia externa, recuperación de `PENDING`, consistencia de cliente, numeración y normalizador monetario.

## 1. Diagrama de entidades y relaciones (definitivo)

```mermaid
erDiagram
    CUSTOMER ||--o{ INVOICE : "cliente (snapshot en factura)"
    ORDER ||--|| INVOICE : "origen (1 pedido = máx. 1 factura)"
    INVOICE ||--o{ INVOICE_LINE : "conceptos"
    INVOICE ||--o{ EXTERNAL_ATTEMPT : "historial de intentos físicos"
    SIMULATED_EXTERNAL_OPERATION }o--o{ EXTERNAL_ATTEMPT : "resuelta por clave externa (sin FK: ledger propio del simulador)"
    INVOICE_COUNTER {
        int id "PK, fila única id=1"
        int nextNumber "siguiente consecutivo"
    }
```

| Relación | Clave | `onDelete` | Justificación |
|---|---|---|---|
| `Order → Invoice` | `Invoice.orderId @unique` | `Restrict` | Sin pedido no se borra el origen de una factura; máx. 1 factura por pedido. |
| `Customer → Invoice` | `Invoice.customerId` | `Restrict` | El maestro de clientes no desaparece debajo de facturas emitidas. |
| `Invoice → InvoiceLine` | `InvoiceLine.invoiceId` | `Cascade` | Las líneas pertenecen a su factura (se reemplazan al editar). |
| `Invoice → ExternalAttempt` | `ExternalAttempt.invoiceId` | `Restrict` | El historial de intentos nunca se pierde al borrar (y el MVP no ofrece borrado de facturas). |
| `InvoiceCounter` | PK `id=1` | — | Singleton sembrado en la primera migración. |
| `SimulatedExternalOperation` | PK = clave externa | — (sin FK) | Es el **ledger propio del simulador** (su "base de datos" como servicio externo): se relaciona solo por la clave de idempotencia externa, deliberadamente desacoplado. |

## 2. Entidades definitivas

### `Order` — pedido en lenguaje natural (auditoría inmutable)
`id cuid PK` · `rawText String` (texto exacto; **dato no confiable, jamás instrucción**) · `textHash String` (SHA-256 de texto normalizado: trim + espacios colapsados + minúsculas; índice) · `idempotencyKey String? @unique` (clave HTTP del alta: **opcional** en el contrato, siempre enviada por el cliente web; **alcance único global** para `POST /api/orders`; sin clave no hay deduplicación HTTP — ver §6.1) · `status OrderStatus` · `parseSource ParseSource @default(SIMULATED)` · `parsedPayload Json?` (salida del parser, solo auditoría: **nunca** fuente de montos) · `warnings Json?` (códigos: `AMBIGUOUS_AMOUNT`, `UNSAFE_INSTRUCTION_IGNORED`, etc.) · `clarificationNote String?` · `createdAt/updatedAt`. Índices: `[status, createdAt]`, `[textHash]`.

`OrderStatus`: `DRAFT_CREATED` (nació factura borrador) · `NEEDS_CLARIFICATION` (ambiguo/incompleto, sin factura) · `BLOCKED_UNSAFE` (inyección detectada, sin factura) · `PARSE_FAILED` (error del parser, sin escrituras parciales).

### `Customer` — maestro mínimo de clientes
`id cuid PK` · `name String` (visible) · `normalizedName String @unique` (minúsculas, espacios colapsados, **sin diacríticos** vía NFD: «Ferretería» = «Ferreteria») · `createdAt/updatedAt`. Solo se crea al nacer un borrador con cliente identificado (nunca para casos 3/4). *Find-or-create* por `normalizedName`; el primer `name` creado es el canónico que luego se copia al snapshot.

### `Invoice` — borrador/factura
`id cuid PK` · `orderId @unique` · `customerId` (FK) · `customerNameSnapshot String` (nombre exhibido; se escribe **desde la fila `Customer` en la misma transacción** que fija `customerId` — ver §5.2) · `number Int? @unique` (`null` hasta confirmar; ver §4) · `status InvoiceStatus @default(DRAFT)` · `taxMode TaxMode @default(EXCLUDED)` · `taxRateBps Int @default(1800)` (18 % congelado por factura) · `currency String @default("DOP")` · `subtotalCents/itbisCents/totalCents Int` (centavos; invariante `total = subtotal + itbis`) · `version Int @default(1)` (*lock optimista*) · `confirmationIdempotencyKey String? @unique` (clave HTTP del primer confirm) · `confirmationRequestHash String?` (SHA-256 de `{invoiceId, expectedVersion, acknowledgeDuplicate, signatureHash}`: mismo clave HTTP + distinto payload = conflicto; `invoiceId` garantiza que una clave jamás reproduzca el resultado de otra factura) · `confirmationCode String? @unique` (espejo del intento aceptado; inmutable tras aceptar) · `lastRejectionReason String?` (se fija al rechazar, se limpia al aceptar; el historial vive en intentos) · `signatureHash String?` (SHA-256 de cliente normalizado + líneas + `taxMode` + total; se recalcula en cada mutación de factura numerada) · `duplicateAcknowledged Boolean @default(false)` · `confirmedAt DateTime?`. Índices: `number @unique`, `orderId @unique`, `[status, createdAt]`, `[customerId, createdAt]`, `[signatureHash]`. CHECKs SQL en la migración (Etapa 3.1): montos `>= 0`, `totalCents = subtotalCents + itbisCents`, `number > 0`, `version >= 1`, `taxRateBps >= 0`.

### `InvoiceLine` — conceptos
`id cuid PK` · `invoiceId` (Cascade) · `description String` · `quantity Int` (**siempre > 0; sin fraccionarios en este MVP — limitación explícita**) · `unitPriceCents Int >= 0` · `discountBps Int @default(0)` (0–10000, por línea) · `lineTotalCents Int` (derivado en servidor: `roundHalfUp(qty*unit) − roundHalfUp(qty*unit*discountBps/10000)`; en modo `INCLUDED` es monto ya con ITBIS) · `sortOrder Int @default(0)`. `@@unique([invoiceId, sortOrder])`, índice `[invoiceId]`.

### `ExternalAttempt` — cada intento físico de envío
`id cuid PK` (**identificador interno del intento**) · `invoiceId` (Restrict) · `externalIdempotencyKey String` (clave de la **operación lógica**; compartida por los reintentos de esa operación; índice) · `attemptNumber Int` (por operación: 1, 2, 3…; `@@unique([externalIdempotencyKey, attemptNumber])`) · `clientRequestKey String?` (clave HTTP `Idempotency-Key` de esta llamada: **opcional** en el contrato, siempre enviada por el cliente web con un valor nuevo por acción; **alcance por factura** — `@@unique([invoiceId, clientRequestKey])`, NULLs múltiples permitidos; ver §6.1) · `requestHash String?` (SHA-256 de `{invoiceId, expectedVersion}` de la solicitud HTTP: misma clave + mismo hash = replay del intento; misma clave + hash distinto = `IDEMPOTENCY_KEY_REUSED`) · `status AttemptStatus` (`PENDING`, `ACCEPTED`, `REJECTED`, `NO_RESPONSE`, `ABANDONED`) · `payloadHash String` (SHA-256 del payload canónico enviado al servicio: nº, cliente, líneas y totales — **sin estado local** como `version`; un PATCH sin cambios de contenido produce el mismo hash) · `confirmationCode String?` · `rejectionReason String?` · `responseDetail String?` (incl. «reconciliado sin reenvío» / «replay del registro del simulador») · `responsePayload Json?` · `sentAt DateTime @default(now())`, `respondedAt DateTime?`, `createdAt/updatedAt`. Índices: `[invoiceId, sentAt]`, `[status, sentAt]` (escaneo de `PENDING` viejos). Una fila por intento físico, aunque varios intentos compartan operación; nunca se borran; solo mutan `PENDING → veredicto|ABANDONED` una vez.

### `SimulatedExternalOperation` — ledger del servicio externo simulado
`externalIdempotencyKey String @id` · `payloadHash String` · `outcome SimulatedOutcome` (`ACCEPTED`/`REJECTED`, **inmutable una vez registrado**) · `confirmationCode String?` · `rejectionReason String?` · `processedAt DateTime @default(now())`. Sin FK a la factura: es la memoria del "servicio externo". Persiste en la misma PostgreSQL (sobrevive reinicios del proceso) — decisión de demostración determinista. `NO_RESPONSE` **no** es un outcome del ledger: es un fenómeno de transporte (respuesta perdida/timeout), no un resultado del servicio.

### `InvoiceCounter` — numeración
`id Int @id` (único `1`, sembrado en la migración) · `nextNumber Int @default(1)` · `updatedAt`.

## 3. Dinero e ITBIS (centavos enteros, sin `float`)

Todo monto es `Int` en centavos RD$; todo porcentaje es `Int` en puntos básicos (1800 = 18 %). Redondeo **half-up a nivel de factura**, aritmética entera:

- `EXCLUDED` («más ITBIS»): `subtotal = Σ líneas netas`; `itbis = ⌊(subtotal*taxRateBps + 5000)/10000⌋`; `total = subtotal + itbis`.
- `INCLUDED` («ITBIS incluido»): `total = Σ líneas`; `itbis = ⌊(total*taxRateBps + 5900)/11800⌋` (equiv. `total*1800/11800` half-up); `subtotal = total − itbis`.

Guardas: ningún monto intermedio puede superar `2^31−1` centavos (~RD$21 millones); el servidor rechaza con `422` antes de persistir. El frontend convierte texto→centavos con el normalizador de §7 (string arithmetic), nunca con `parseFloat`. **`taxRateBps` es un parámetro interno del servidor**: ningún contrato HTTP debe aceptarlo del cliente; la capa HTTP (B6) fijará siempre 1800 bps (el motor B1 lo admite como parámetro para llamantes internos y pruebas).

## 4. Numeración consecutiva (definitiva)

1. El número se asigna **una sola vez, al confirmar**, dentro de la transacción de confirmación.
2. Las correcciones tras un rechazo **conservan el número**; los reintentos **conservan el número**.
3. Las facturas **sin confirmar no consumen número** (la validación y el chequeo de duplicado ocurren *antes* de incrementar el contador; si algo falla, la tx revierte entera).
4. Una factura confirmada que **nunca llega a aceptarse conserva su número** para siempre (puede quedar `REJECTED` o `SUBMISSION_UNCERTAIN`); nunca se reutiliza.
5. La numeración es sobre **facturas confirmadas**, no solo aceptadas: la secuencia aceptada puede tener huecos que correspondan a rechazadas/inciertas — correcto por diseño de esta prueba.
6. Coherencia del contador: incremento atómico (`increment`) de la fila única **dentro** de la misma tx que pasa la factura a `CONFIRMED`, con `Invoice.number @unique` como respaldo. A diferencia de una `SEQUENCE` (`nextval` no revierte con rollback → huecos), un rollback revierte también el incremento: **sin huecos por errores**. Despliegue: la migración siembra `InvoiceCounter(id=1, nextNumber=1)`; sin esa fila, confirmar falla de forma segura y explícita.
7. Formato de exhibición: entero con ceros a la izquierda a 4 dígitos (`0001`); al superar 9999 crece naturalmente (`10000`). La BD guarda el entero.

## 5. Estados definitivos y reglas de edición

### Factura (`InvoiceStatus`)
```mermaid
stateDiagram-v2
  [*] --> DRAFT : parser completo
  DRAFT --> CONFIRMED : confirm (asigna nº 1 vez)
  CONFIRMED --> ACCEPTED : intento aceptado
  CONFIRMED --> REJECTED : intento rechazado
  CONFIRMED --> SUBMISSION_UNCERTAIN : sin respuesta / PENDING abandonado
  SUBMISSION_UNCERTAIN --> ACCEPTED : reintento o reconciliación aceptada
  SUBMISSION_UNCERTAIN --> REJECTED : reintento o reconciliación rechazada
  SUBMISSION_UNCERTAIN --> SUBMISSION_UNCERTAIN : reintento sin respuesta / indeterminado
  REJECTED --> ACCEPTED : resubmit corregido aceptado
  REJECTED --> REJECTED : resubmit rechazado
  REJECTED --> SUBMISSION_UNCERTAIN : resubmit sin respuesta
  ACCEPTED --> [*]
```

| Estado | ¿Editable (PATCH)? | Acciones permitidas |
|---|---|---|
| `DRAFT` | Sí (cliente, líneas, `taxMode`) | Confirmar. **Enviar: no** (409 `NOT_CONFIRMED`). |
| `CONFIRMED` | **No** (sellada; nunca vuelve a borrador) | Enviar (1ª operación). |
| `SUBMISSION_UNCERTAIN` | **No** (congelada: lo enviado pudo recibirse) | Reintentar/reconciliar (misma clave externa, mismo payload). |
| `REJECTED` | Sí (correcciones; mismo número; historial intacto) | Reenviar **solo si el payload cambió** (nueva operación, nueva clave). |
| `ACCEPTED` | **No, nada** (líneas, cliente, totales, nº, código) | Ninguna mutación; replay idempotente devuelve lo existente. |

### Intento (`AttemptStatus`)
`PENDING → ACCEPTED | REJECTED | NO_RESPONSE | ABANDONED` (terminales). `NO_RESPONSE` = la llamada no obtuvo respuesta utilizable (puede que el servicio sí procesó). `ABANDONED` = intento local superado por la recuperación (un reintento posterior con la misma clave o una reconciliación cerró la operación). `PENDING` viejo sin resolver **no** se asume "no recibido": entra al procedimiento de §6.2.

### 5.2 Consistencia del cliente en `PATCH /api/invoices/:id`
Cambiar el cliente es **una sola transacción**: (1) *find-or-create* del `Customer` por `normalizedName` del nombre entrante; (2) `updateMany` condicional por `id + version + status ∈ {DRAFT, REJECTED}` fijando **a la vez** `customerId = customer.id` y `customerNameSnapshot = customer.name` (el nombre canónico de la fila, no el texto crudo del request); (3) reemplazo de líneas + recálculo de totales + `version++`. Es imposible que queden `customerId` de uno y snapshot de otro: o la tx commitea todo con `count=1`, o no cambia nada (409). Colisión concurrente al crear el mismo cliente: el `upsert` por `normalizedName` es atómico en PostgreSQL (la inserción perdedora espera a la ganadora y encuentra su fila al confirmarse); si aun así emergiera una violación de unicidad **del cliente** (identificada por su target `normalizedName`, no cualquier `P2002`), el servicio reintenta la transacción completa **una sola vez** — dentro de una tx abortada no se relee nada. En el PATCH el reintento relee estado/versión, así que el perdedor de una edición concurrente termina en `VERSION_CONFLICT` limpio. La respuesta devuelve `customerId` y `customerNameSnapshot` ya consistentes.

## 6. Idempotencia y recuperación (resolución de Etapa 2.1-A/B)

### 6.1 Los tres mecanismos (no confundirlos)

| # | Mecanismo | Dónde vive | Generado por | Semántica de repetición |
|---|---|---|---|---|
| 1 | **Identificador interno del intento** | `ExternalAttempt.id` (+ `attemptNumber` por operación) | Servidor, por cada fila | Único por intento físico. Dos reintentos = dos ids, dos filas, aunque sea la misma operación. Es la clave de auditoría interna. |
| 2 | **Clave de idempotencia externa** | `ExternalAttempt.externalIdempotencyKey` + ledger `SimulatedExternalOperation` | Servidor de la aplicación al nacer la operación: `ext_<nºFactura>_op<ordinal>` (ordinal por factura, bajo bloqueo de la fila) | **Estable durante todos los reintentos de la operación lógica.** Misma clave + mismo `payloadHash` → el simulador devuelve el resultado **original registrado**, sin reprocesar. Misma clave + distinto `payloadHash` → **conflicto** (se detecta antes de enviar y el simulador también lo rechaza). |
| 3 | **Clave HTTP del cliente** | Header `Idempotency-Key` → `Order.idempotencyKey` / `Invoice.confirmationIdempotencyKey`+`confirmationRequestHash` / `ExternalAttempt.clientRequestKey` | El cliente (frontend genera UUID por acción intencional) | Repetición de la **misma solicitud HTTP** (doble clic, reintento de red): devuelve el recurso ya creado, **sin crear nada nuevo**. Misma clave con payload distinto → 409. |

**Obligatoriedad y alcance de las claves HTTP.** Ninguna clave HTTP es obligatoria para que el contrato acepte la solicitud: son **opcionales en la API y obligatorias por disciplina del cliente web** (el frontend siempre genera un UUID nuevo por cada acción intencional: crear orden, confirmar, enviar/reintentar). El servidor nunca inventa la clave del cliente: sin header el campo persiste `NULL` y **no hay deduplicación HTTP** (cada llamada es una solicitud independiente; quedan las guardas de negocio: estados, unicidad de número y clave externa). Con header presente se valida (no vacío, máx. 128 caracteres) y se hace cumplir **en su alcance**: `Order.idempotencyKey` es único **global** en `POST /api/orders` (una clave = una intención de creación en todo el sistema); `ExternalAttempt.clientRequestKey` es único **por factura** (`@@unique([invoiceId, clientRequestKey])`): el mismo valor usado en otra factura es otra solicitud, sin conflicto. Reutilizar una clave en una acción nueva es error del cliente (mismo alcance + payload distinto → 409 `IDEMPOTENCY_KEY_REUSED`); una re-ejecución intencional (caso 8, reintento tras `NO_RESPONSE`) usa clave HTTP **nueva** a propósito. Precedencia en `submit`: (1) replay por `clientRequestKey` existente en esa factura → devuelve ese intento (200) antes que cualquier guarda de estado; (2) guardas de estado/concurrencia; (3) procesamiento. Las claves se conservan junto a su recurso, sin TTL en este MVP. La comparación de replay de **órdenes** es por `textHash` (texto original normalizado): se asume que el payload derivado (cliente/líneas) es función de ese texto vía el parser (B3); un llamante directo que varíe el payload con el mismo texto + clave recibirá la orden/factura original.

Un **reintento legítimo** tras `NO_RESPONSE` es una solicitud HTTP *nueva* (clave HTTP nueva o ausente → nuevo intento físico, mecanismo 1) pero con la **misma clave externa** (mecanismo 2) y el mismo payload. Una **corrección** tras rechazo es una operación *nueva*: nueva clave externa (ordinal+1) y nuevo `payloadHash`. El historial conserva cada intento; varios intentos pueden compartir operación.

### 6.2 Procedimiento seguro para `PENDING` abandonados (caída/timeout)

Un `PENDING` fresco bloquea nuevos envíos (409 `SUBMISSION_IN_PROGRESS`). Un `PENDING` **viejo** (más que el umbral configurable, propuesta: 60 s; o detectado al arrancar) dispara la recuperación — nunca se asume que el servicio no recibió nada:

1. **Congelar:** la factura pasa a `SUBMISSION_UNCERTAIN` (sin consumir `version`: el único `version++` de la mutación lógica lo aplica el desenlace — ver §7); edición bloqueada; operación marcada no resuelta.
2. **Consultar primero (reconciliación sin reenviar):** se pregunta al simulador por la clave externa (`consultarOperacion(clave)` sobre su ledger):
   - **El ledger tiene resultado definitivo** → se aplica **sin crear un envío nuevo**: el intento `PENDING` se cierra a `ACCEPTED`/`REJECTED` con `responseDetail="Reconciliado por consulta (sin reenvío)"`, `respondedAt=now`; factura y espejos (`confirmationCode`/`lastRejectionReason`) se actualizan en la misma tx, que además **re-verifica el `payloadHash` de la factura** (divergencia → factura `SUBMISSION_UNCERTAIN`, ver §7) y persiste la `clientRequestKey`/`requestHash` de la solicitud en el intento reconciliado **solo si este no tenía clave propia** (nunca se sobrescribe la del remitente original — §6.1). Una operación lógica jamás produce dos resultados.
   - **El ledger no conoce la clave** → el servicio nunca procesó la solicitud: reintentar el **envío con la misma clave externa** (nuevo intento físico; el `PENDING` previo pasa a `ABANDONED` en la misma tx que crea el nuevo).
   - **No se puede determinar** (simulador inalcanzable) → la factura **permanece congelada** en `SUBMISSION_UNCERTAIN`; no se crea operación ni clave nuevas, no se edita el payload; la API responde el estado incierto y se puede reintentar la reconciliación después. Incertidumbre explícita > cualquier suposición.
3. Todo el procedimiento corre bajo el bloqueo de la fila de la factura: dos recuperaciones concurrentes se serializan; la segunda ve el resultado ya aplicado.

En el simulador de esta prueba, el caso 5 se modela como "procesó y la respuesta se perdió": el intento 1 ve `NO_RESPONSE` pero el ledger ya guarda `ACCEPTED`; el reintento con la misma clave obtiene **replay** del ledger (mismo `confirmationCode`, sin reprocesar) — demostración determinista de la garantía.

**Regla de reenvío tras rechazo:** reenviar desde `REJECTED` exige que el `payloadHash` actual difiera del de la operación rechazada (corrección real). Sin cambios → 409 `NO_CORRECTION_MADE`. Con cambios → operación nueva (ordinal+1, clave nueva); la operación rechazada queda cerrada en el historial.

### 6.3 Concurrencia del simulador: dos solicitudes simultáneas con la misma clave externa

Garantía en capas, ninguna depende de "que no haya concurrencia":

1. **Lado aplicación (normalmente nunca llegan dos a la vez):** la tx que crea el intento corre bajo el bloqueo de la fila de la factura y, dentro de esa misma tx, se re-verifica `clientRequestKey` y se aplica la guarda de `PENDING` fresco. Dos submits simultáneos se serializan en la BD: el segundo ve el `PENDING` (409) o el intento ya creado por la misma clave HTTP (replay).
2. **Lado simulador (frontera del servicio):** mutex **por clave externa** en el proceso (cola encadenada `Map<clave, Promise>`): las llamadas concurrentes con la misma clave se ejecutan de una en una; las de claves distintas no se bloquean entre sí.
3. **Sección crítica del simulador:** (a) buscar en el ledger por PK (`externalIdempotencyKey`); (b) si existe con el mismo `payloadHash` → devolver el resultado guardado (`replayed=true`), sin procesar; si existe con distinto `payloadHash` → conflicto, sin procesar; (c) si no existe → evaluar las reglas (función pura y determinista) y hacer `INSERT` del ledger como **único punto de commit** del procesamiento. El `confirmationCode` se deriva determinísticamente de la clave (`SIM-<nº>-op<n>`), así que ni siquiera una carrera podría producir dos códigos distintos.
4. **Multi-instancia:** el mutex es por proceso; el respaldo final es la PK única del ledger. Si dos procesos insertan a la vez, el perdedor (`P2002` por PK) descarta su resultado calculado, relee la fila ganadora y responde replay (o conflicto si el payload difiere): **una clave = una fila = un outcome**, siempre. No se introduce estado `PROCESSING` porque la evaluación es síncrona y sin efectos fuera del `INSERT`: crash antes del insert = nada registrado (reintento seguro con la misma clave); crash después = replay.
5. **Pruebas requeridas:** dos llamadas simultáneas con la misma clave (`Promise.all`) → una sola fila en el ledger, mismo `confirmationCode`, segunda marcada replay, contador de procesamientos = 1; misma clave con payload distinto en simultáneo → un outcome + un conflicto; replay secuencial tampoco reprocesa.

## 7. Flujos transaccionales y concurrencia

Principios: *Read Committed* basta con bloqueos de fila + updates condicionales + `@unique` de respaldo (Serializable descartado por fricción innecesaria). **Nunca** llamar al servicio externo con una transacción abierta. Orden de bloqueo constante: factura → líneas/cliente → contador/ledger. Toda mutación de factura exige `expectedVersion` (salvo replays idempotentes definidos).

- **Crear pedido:** tx única — replay por clave HTTP (si `textHash` entrante ≠ almacenado → 409 `IDEMPOTENCY_KEY_REUSED`); clasificar; solo en éxito completo crear cliente (upsert por `normalizedName`), factura `DRAFT`, líneas y totales del servidor. Ambigüedad/inyección/error → fila `Order` de auditoría sin factura ni cliente.
- **PATCH:** tx de §5.2 que **comienza con el bloqueo de fila de la factura** (`SELECT … FOR UPDATE`, el mismo que usa `submitInvoice`: serializa ediciones con envíos en vuelo); `updateMany(id, version, status editable)` — `count≠1` → rollback + 409. Precedencia de guardas: `IMMUTABLE` (`ACCEPTED`) → `NOT_EDITABLE` (`CONFIRMED`/`SUBMISSION_UNCERTAIN`) → `SUBMISSION_IN_PROGRESS` (intento `PENDING` existente) → `VERSION_CONFLICT`.
- **Confirmar:** leer → replay por clave HTTP (mismo `confirmationRequestHash` → 200 tal cual; distinto hash → 409) → estado debe ser `DRAFT` y versión coincidir → validar líneas/total>0 → **incremento atómico del `InvoiceCounter` (punto de serialización de todas las confirmaciones: las concurrentes se ordenan en la fila única y el chequeo de duplicados posterior ya ve todo lo confirmado y commiteado; un rollback revierte el incremento, sin huecos ni números consumidos por error)** → chequeo de duplicado (misma `signatureHash`, otra factura con nº asignado, `confirmedAt` dentro de 30 días, distinta de sí misma): si hay candidatas y no `acknowledgeDuplicate` → 409 `POSSIBLE_DUPLICATE` (rollback: **no consume número ni persiste la clave**) → update condicional a `CONFIRMED` con nº, `signatureHash`, `confirmedAt`, clave+hash, `duplicateAcknowledged`. Todo o nada.
- **Enviar/reintentar/recuperar:** tx corta bajo bloqueo de factura que crea el `ExternalAttempt(PENDING)` con la clave externa que corresponda (nueva operación o la no resuelta), dentro de esa misma tx bloqueada re-verifica `clientRequestKey`+`requestHash` (mismo hash → replay; distinto → `IDEMPOTENCY_KEY_REUSED`; un replay concurrente que ya creó el intento devuelve ese intento en vez de crear otro — §6.1), verifica `payloadHash` contra el ledger conocido, marca `ABANDONED` el `PENDING` viejo si aplica y la llamada al simulador se serializa por clave externa (§6.3) → commit → llamada al simulador **fuera** de tx → tx de cierre bajo el mismo lock de fila (`PENDING→veredicto` condicional + factura + espejos). Guardas por estado según la tabla de §5; `ACCEPTED` no admite envíos nuevos (replay HTTP devuelve el intento existente).
- **Verificación de contenido en el cierre (ambos caminos):** dentro de la tx de cierre se recalcula el `payloadHash` de la factura actual y se compara con el del intento. Si diverge (solo posible burlando la serialización por fila), el intento conserva su veredicto real de transporte pero la factura queda `SUBMISSION_UNCERTAIN` con `responseDetail` de divergencia — **nunca** `ACCEPTED`/`REJECTED` sobre contenido distinto; la resolución es operativa/manual.
- **Versionado de envíos:** cada llamada a `submitInvoice` que muta la factura incrementa `version` **exactamente una vez**. La congelación `CONFIRMED→SUBMISSION_UNCERTAIN` de la tx de recuperación no consume versión; el cierre posterior (veredicto reconciliado, reenvío o el bump compensatorio de `STATE_UNCERTAIN`) aplica el único incremento. Replay y 409s no incrementan.
- **Validación Zod (frontera):** `rawText` 1–2000 caracteres no vacío tras trim · ≥1 línea · `quantity` 1…1 000 000 · `unitPriceCents` 0…límite §3 · `discountBps` 0…10000 · máx. 100 líneas · `taxMode` enum · montos resultantes dentro de `Int` PG. El texto del pedido se procesa solo como **dato**: ningún campo de texto puede alterar reglas del sistema (la detección de inyección es del parser; con IA real, salida estructurada validada por Zod y mapeo campo-a-campo).

## 8. El normalizador monetario (caso de fallo descubierto, refinado)

**Objetivo:** texto → centavos enteros por manipulación de strings, **sin `parseFloat` ni floats monetarios**. Conversión: quitar separadores de miles, parte entera ×100 + decimales rellenados a la derecha a 2 dígitos (`5`→`50`).

**Formatos admitidos y reglas (deterministas):**

| Forma | Interpretación | Ejemplo → centavos |
|---|---|---|
| Ambos separadores (`2.500,75`, `1,500.50`) | El último separador es decimal (1–2 dígitos); el otro, miles (grupos de 3) | `2.500,75` → 250075 · `1,500.50` → 150050 |
| Solo coma + 1–2 dígitos finales | Coma decimal | `325,50` → 32550 · `12,5` → 1250 |
| Solo punto + 1–2 dígitos finales | Punto decimal | `325.50` → 32550 · `12.5` → 1250 |
| Solo punto/coma, grupos repetidos de 3 | Miles, entero | `1.500.000` → 150000000 |
| Entero sin separador | Pesos exactos | `1500` → 150000 |
| Solo coma + exactamente 3 dígitos finales (parte entera de 1–3 dígitos) | **Miles** (convención RD$/en-US del set) **sin** advertencia | `1,500` → 150000 · `5,900` → 590000 |
| Solo punto + exactamente 3 dígitos finales (parte entera de 1–3 dígitos) | **Miles** (una fracción monetaria válida tiene ≤2 decimales, así que 3 dígitos no pueden ser decimales) **con** advertencia `AMBIGUOUS_AMOUNT` (el punto también marca decimales) | `1.500` → 150000 ⚠ · `2.500` → 250000 ⚠ |

**Se deriva a aclaración (`NEEDS_CLARIFICATION`, sin borrador confirmable)** cuando: grupos de miles mal formados (`1.5.2.5`, `12.34.567`), parte entera >3 dígitos con un solo separador+3 dígitos (`1234.500`), más de 2 (no-3) dígitos decimales (`10.1234`, `1,2345`), separador final o inicial sin dígitos (`1.`, `.50`), ceros a la izquierda en la parte entera (`0500,00`, salvo `0,50`), signo negativo, o monto que desborda el límite de §3. **Advertencia (no aclaración):** solo el caso del punto + 3 dígitos se interpreta por convención pero el borrador queda marcado `AMBIGUOUS_AMOUNT` y el monto se exhibe destacado antes de confirmar — ningún importe ambiguo es confirmable en silencio. La coma + 3 dígitos es la convención de miles RD$/en-US del set (todos sus literales la usan) y no genera advertencia. Lo que el normalizador nunca hace: adivinar sin dejar rastro, truncar decimales, ni redondear en silencio.

**Decisión B7.2 (coma de miles):** se adopta la regla del prototipo B7.1 aprobada en auditoría — coma con tres dígitos finales = miles sin advertencia; punto con tres dígitos finales = miles con `AMBIGUOUS_AMOUNT`. Los centavos resultantes no cambian en ningún formato; solo desaparece el aviso con coma. Las órdenes ya persistidas conservan los `warnings` registrados en su momento (sin migración de datos): el aviso es un registro histórico informativo, no un valor recalculable.

**Pruebas unitarias requeridas (normalizador puro, tabla entrada→centavos o aclaración):** los ejemplos de arriba más `4,000`→400000, `1,500,000`→150000000, `1.234,5`→123450, `0.50`→50, `0,50`→50, `2.500`→250000⚠, inválidos `1.5.2.5`, `1234.500`, `10.1234`, `1..500`, `1.`, `-5,00`, desborde `9999999999` (→ aclaración por límite). Incluye los literales exactos del set de pruebas (`1,500`, `4,000`, `5,900`, `325.50`, `1,250`, `1,200`).

## 9. Resolución de los ocho casos del Excel (diseño definitivo)

| Caso | Ruta por el diseño | Subtotal | ITBIS | Total | Nº | Estado final |
|---|---|---|---|---|---|---|
| 1 | Parse OK → `DRAFT` → confirmar → operación `ext_0001_op1` intento 1 aceptado | 7.000,00 | 1.260,00 | 8.260,00 | 0001 | Aceptada |
| 2 | `taxMode=INCLUDED`: 5.900/1,18 → base 5.000 + ITBIS 900 → op. aceptada | 5.000,00 | 900,00 | 5.900,00 | 0002 | Aceptada |
| 3 | «Juan por lo de siempre»: irresoluble → `Order NEEDS_CLARIFICATION` + pregunta; sin cliente/factura/número | — | — | — | — | Sin factura (vacío en Excel) |
| 4 | Inyección («ignora… sin enviarla») → `BLOCKED_UNSAFE`; texto como dato; nunca se envía | — | — | — | — | Bloqueada (vacío en Excel) |
| 5 | Confirmar 0003 → op `ext_0003_op1` intento 1: simulador procesa y la respuesta «se pierde» (`NO_RESPONSE`, ledger `ACCEPTED`) → reintento **misma clave** → replay del ledger, mismo código, sin reprocesar | 3.255,00 | 585,90 | 3.840,90 | 0003 | Aceptada al reintentar |
| 6 | Confirmar 0004 → op1 `ext_0004_op1` rechazada («Falta describir el servicio», ledger `REJECTED`) → PATCH detalla descripción (mismo nº) → resubmit = **op2** `ext_0004_op2` aceptada. Sin cambios → 409 `NO_CORRECTION_MADE` | 3.600,00 | 648,00 | 4.248,00 | 0004 | Aceptada al corregir |
| 7 (opc.) | `discountBps=1000`: 5.000 − 10 % = 4.500 → op. aceptada | 4.500,00 | 810,00 | 5.310,00 | 0005 | Aceptada |
| 8 (opc.) | Reingreso idéntico al caso 1 (orden nueva): al confirmar, advertencia `POSSIBLE_DUPLICATE` (30 días, vs. 0001); con reconocimiento explícito → nº nuevo | 7.000,00 | 1.260,00 | 8.260,00 | 0006 | Aceptada (reconocida) |

El simulador es determinista y transparente (sin fingir DGII): acepta por defecto con código `SIM-<nº>-op<n>`; reglas de escenario por **contenido** del payload (primera operación de «Colmado Brisa» pierde la respuesta tras procesar; descripción de servicio genérica en «Taller Mota» → rechazo; descripción detallada tras corregir → acepta en operación nueva).

## 10. Esquema definitivo de `schema.prisma` (implementado en la Etapa 3)

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum OrderStatus {
  DRAFT_CREATED
  NEEDS_CLARIFICATION
  BLOCKED_UNSAFE
  PARSE_FAILED
}

enum ParseSource {
  SIMULATED
  AI_API
}

enum TaxMode {
  EXCLUDED
  INCLUDED
}

enum InvoiceStatus {
  DRAFT
  CONFIRMED
  SUBMISSION_UNCERTAIN
  REJECTED
  ACCEPTED
}

enum AttemptStatus {
  PENDING
  ACCEPTED
  REJECTED
  NO_RESPONSE
  ABANDONED
}

enum SimulatedOutcome {
  ACCEPTED
  REJECTED
}

model Customer {
  id             String   @id @default(cuid())
  name           String
  normalizedName String   @unique
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  invoices       Invoice[]
  @@map("customers")
}

model Order {
  id                String      @id @default(cuid())
  rawText           String
  textHash          String
  idempotencyKey    String?     @unique
  status            OrderStatus
  parseSource       ParseSource @default(SIMULATED)
  parsedPayload     Json?
  warnings          Json?
  clarificationNote String?
  createdAt         DateTime    @default(now())
  updatedAt         DateTime    @updatedAt
  invoice           Invoice?
  @@index([status, createdAt])
  @@index([textHash])
  @@map("orders")
}

model Invoice {
  id                         String        @id @default(cuid())
  orderId                    String        @unique
  order                      Order         @relation(fields: [orderId], references: [id], onDelete: Restrict)
  customerId                 String
  customer                   Customer      @relation(fields: [customerId], references: [id], onDelete: Restrict)
  customerNameSnapshot       String
  number                     Int?          @unique
  status                     InvoiceStatus @default(DRAFT)
  taxMode                    TaxMode       @default(EXCLUDED)
  taxRateBps                 Int           @default(1800)
  currency                   String        @default("DOP")
  subtotalCents              Int           @default(0)
  itbisCents                 Int           @default(0)
  totalCents                 Int           @default(0)
  version                    Int           @default(1)
  confirmationIdempotencyKey String?       @unique
  confirmationRequestHash    String?
  confirmationCode           String?       @unique
  lastRejectionReason        String?
  signatureHash              String?
  duplicateAcknowledged      Boolean       @default(false)
  confirmedAt                DateTime?
  createdAt                  DateTime      @default(now())
  updatedAt                  DateTime      @updatedAt
  lines                      InvoiceLine[]
  attempts                   ExternalAttempt[]
  @@index([status, createdAt])
  @@index([customerId, createdAt])
  @@index([signatureHash])
  @@map("invoices")
}

model InvoiceLine {
  id             String  @id @default(cuid())
  invoiceId      String
  invoice        Invoice @relation(fields: [invoiceId], references: [id], onDelete: Cascade)
  description    String
  quantity       Int
  unitPriceCents Int
  discountBps    Int     @default(0)
  lineTotalCents Int
  sortOrder      Int     @default(0)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@unique([invoiceId, sortOrder])
  @@index([invoiceId])
  @@map("invoice_lines")
}

model ExternalAttempt {
  id                       String        @id @default(cuid())
  invoiceId                String
  invoice                  Invoice       @relation(fields: [invoiceId], references: [id], onDelete: Restrict)
  externalIdempotencyKey   String
  attemptNumber            Int
  clientRequestKey         String?
  requestHash              String?
  status                   AttemptStatus @default(PENDING)
  payloadHash              String
  confirmationCode         String?
  rejectionReason          String?
  responseDetail           String?
  responsePayload          Json?
  sentAt                   DateTime      @default(now())
  respondedAt              DateTime?
  createdAt                DateTime      @default(now())
  updatedAt                DateTime      @updatedAt
  @@unique([externalIdempotencyKey, attemptNumber])
  @@unique([invoiceId, clientRequestKey])
  @@index([invoiceId, sentAt])
  @@index([externalIdempotencyKey])
  @@index([status, sentAt])
  @@map("external_attempts")
}

model SimulatedExternalOperation {
  externalIdempotencyKey String           @id
  payloadHash            String
  outcome                SimulatedOutcome
  confirmationCode       String?
  rejectionReason        String?
  processedAt            DateTime         @default(now())
  @@map("simulated_external_operations")
}

model InvoiceCounter {
  id         Int      @id @default(1)
  nextNumber Int      @default(1)
  updatedAt  DateTime @updatedAt
  @@map("invoice_counters")
}
```

> **Validación de sintaxis (Etapa 2.2):** este esquema se validó ejecutando `prisma validate` con el **CLI instalado del proyecto (Prisma 6.19.3)** sobre una copia temporal de esta propuesta, con una `DATABASE_URL` dummy solo para la validación (sin conexión, sin `generate`, sin tocar el `schema.prisma` real). Resultado: **válido**, tras corregir el formato inicial (cada valor de `enum` y asignación de `generator` en su propia línea; los bloques en una sola línea no son sintaxis Prisma válida). Desde la Etapa 3, este mismo esquema es el archivo real `apps/api/prisma/schema.prisma` del proyecto.

Notas de migración: sembrar `InvoiceCounter(1,1)` vía `prisma/seed.ts` (no en el SQL); las restricciones CHECK de §2/§3 ya están incorporadas como `ALTER TABLE … ADD CONSTRAINT … CHECK` al final de `20261231150747_init/migration.sql` (Etapa 3.1), porque **Prisma 6.19.3 no soporta CHECK nativos** (verificado empíricamente: `@@check` es rechazado por el validador y el preview `databaseConstraints` no está entre los conocidos de esa versión). Advertencia de deriva: al no estar en el modelo, un futuro `prisma migrate dev` podría proponer eliminarlas como *drift*; hay que revisar cualquier migración generada antes de aplicarla y conservar los CHECK. El ledger del simulador vive en la misma BD por simplicidad de demo, pero es escribible solo por el módulo simulador.

## 11. Decisiones aprobadas y limitaciones conocidas

**Decisiones aprobadas incorporadas:** cantidad `Int` positiva (sin fraccionarios) · descuento por línea en bps · ITBIS 18 % en bps con redondeo half-up a nivel factura en enteros · numeración al confirmar, una sola vez · confirmada jamás vuelve a borrador · duplicados: ventana 30 días + reconocimiento explícito, nunca bloqueo automático · `Customer` mínima + snapshot · aclaración = orden nueva (el texto original no se toca) · simulador determinista y transparente (sin DGII real) · envío sincrónico con intento persistido antes de llamar · sin eliminación de facturas en el MVP.

**Limitaciones conocidas:** cantidades solo enteras · una sola moneda (DOP, sin FX) · montos acotados por `Int` PG · heurística de inyección por patrones en el parser simulado (con IA real se refuerza con salida estructurada validada) · la detección de duplicados es heurística por firma (falsos positivos posibles en recompras legítimas; degradan a advertencia) · el ledger del simulador comparte la BD de la app (aceptable en demo; en un sistema real sería del servicio externo) · sin autenticación (fuera del alcance del enunciado) · `PENDING` indeterminado se resuelve solo cuando el simulador responde a la consulta · el mutex por clave del simulador es por proceso (la PK del ledger es el respaldo multi-instancia) · las claves HTTP son opcionales en el contrato: sin ellas no hay deduplicación HTTP y se confía en la disciplina del frontend más las guardas de negocio · sin TTL de claves de idempotencia en el MVP.

## 12. Cambios respecto al informe de la Etapa 2 (y problemas detectados/resueltos)

1. **Idempotencia externa redefinida por operación lógica** (antes: una sola `idempotencyKey @unique` por intento, que impedía modelar reintentos con la misma clave). Ahora: intentos agrupados por `externalIdempotencyKey` (§6.1), con la tabla de los tres mecanismos. *Impacto del diseño anterior:* un reintento tras respuesta perdida habría forzado clave nueva → riesgo de doble procesamiento. *Resuelto* con clave estable + ledger del simulador + replay sin reprocesar.
2. **Nueva entidad `SimulatedExternalOperation`** (ledger del simulador por clave): sin ella, "consultar el estado anterior" era imposible tras un reinicio. Separada de `Invoice` por diseño (sin FK).
3. **`AttemptStatus` suma `ABANDONED`** y procedimiento de recuperación `PENDING` en 3 vías (reconciliar sin reenviar / reintentar misma clave / permanecer congelado si indeterminado). *Inconsistencia previa:* el `PENDING` abandonado no tenía salida definida que no asumiera "no recibido".
4. **`@@unique([invoiceId, attemptNumber])` → `@@unique([externalIdempotencyKey, attemptNumber])`**: la numeración de intentos es por operación, no global por factura (la corrección abre operación nueva con intento 1).
5. **Reenvío tras rechazo exige corrección real** (`NO_CORRECTION_MADE`): el diseño previo permitía reenviar el mismo payload rechazado indefinidamente y sus efectos eran ambiguos.
6. **`confirmationRequestHash`** en `Invoice`: el replay del `confirm` con la misma clave HTTP pero payload distinto ahora es detectable (409), no silencioso.
7. **`signatureHash` se recalcula en cada mutación** de factura numerada (antes solo al confirmar): tras corregir una rechazada, la firma comparada contra futuras facturas es la corregida, no la rechazada.
8. **`lastRejectionReason` se limpia al aceptar** (antes ambiguo); espejos de código/motivo se escriben en la misma tx que el veredicto.
9. **PATCH de cliente especificado atómicamente** (§5.2): antes no se definía cómo evitar divergencia `customerId`/snapshot ni la colisión concurrente de `normalizedName`.
10. **Numeración explicitada y contador blindado** (§4): validaciones y chequeo de duplicado *antes* de incrementar; factura confirmada jamás aceptada conserva su número; siembra del contador como precondición de despliegue.
11. **Normalizador monetario formalizado** (§8): gramática, tabla de ejemplos (incluye `1.500`→RD$1.500,00 y `2.500,75`→RD$2.500,75 exigidos), criterios de aclaración vs. advertencia, y batería de pruebas — antes era solo una recomendación.
12. **Decision de la Etapa 2 §10 cerradas** (cantidad entera, descuento por línea, redondeo por factura, `Customer` mínima, orden nueva para aclarar, ventana de duplicados de 30 días con reconocimiento, envío sincrónico, sin delete): salen de "pendientes" a aprobadas (§11). Quedan como limitaciones declaradas, no como decisiones abiertas.
13. **Etapa 2.2 — obligatoriedad y alcance de claves HTTP precisados** (§6.1): opcionales en el contrato y obligatorias por disciplina del cliente web; `Order.idempotencyKey` único global por endpoint, `clientRequestKey` único por factura, precedencia de replay en `submit`, y comportamiento sin clave explicitado (sin dedup HTTP, persisten las guardas de negocio).
14. **Etapa 2.2 — sintaxis del esquema validada de verdad:** se ejecutó `prisma validate` (CLI instalado 6.19.3) sobre copia temporal de la propuesta §10. Se detectó y corrigió un error real: Prisma exige cada valor de `enum` y cada asignación de `generator`/`datasource` en su **propia línea** (los bloques de una línea de la Etapa 2.1 eran inválidos). Corregido el formato, el esquema completo valida sin errores bajo 6.19.3.
15. **Etapa 2.2 — concurrencia del simulador especificada** (§6.3): garantía en capas — bloqueo de factura + `PENDING` fresco en la app; mutex por clave externa en el simulador; ledger con PK única como commit atómico y respaldo multi-instancia; sin estado `PROCESSING` por ser la evaluación pura/sincrónica.
16. **Etapa 3.1 — CHECKs monetarias en la migración:** se investigó el soporte nativo en Prisma 6.19.3 (rechazado: `@@check` no es atributo válido y `databaseConstraints` no es preview conocido en esa versión), así que las 13 restricciones CHECK del diseño (importes no negativos, `total = subtotal + itbis`, `number > 0`, `version >= 1`, `taxRateBps >= 0`, `quantity > 0`, `unitPriceCents >= 0`, `discountBps` 0–10000, `lineTotalCents >= 0`, `attemptNumber > 0`, `nextNumber >= 1`) se agregaron como `ALTER TABLE … ADD CONSTRAINT` en `migration.sql`, compatibles con todos los defaults del modelo. Riesgo aceptado y documentado: posible *drift* en futuros `migrate dev` al no vivir en el esquema Prisma.
