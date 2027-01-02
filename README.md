# DMAIA AI Solutions — Prueba técnica: Pasante Desarrollador Full Stack con IA

[![CI](https://github.com/oliverdiaz873/dmaia-fullstack-technical-assessment/actions/workflows/ci.yml/badge.svg)](https://github.com/oliverdiaz873/dmaia-fullstack-technical-assessment/actions/workflows/ci.yml)

Aplicación web de **facturación asistida por IA**: una persona escribe un pedido en lenguaje natural (como por WhatsApp), el sistema lo interpreta para armar un **borrador de factura**; la persona lo revisa y corrige; al confirmar se calcula el ITBIS (18 %), se asigna un **número consecutivo**, se guarda en PostgreSQL y se envía a un **servicio externo simulado** que acepta, rechaza o no responde.

## Enlaces

| Recurso | URL |
|---|---|
| Aplicación publicada | <https://dmaia-fullstack-technical-assessmen.vercel.app/> |
| API — health check | <https://dmaia-fullstack-technical-assessment.onrender.com/api/health> |
| Repositorio público | <https://github.com/oliverdiaz873/dmaia-fullstack-technical-assessment> |

> **Estado:** aplicación desplegada y verificada en producción (frontend + API + base de datos). El parser de pedidos y el servicio externo de facturación son **simulados de forma determinista** dentro del proyecto — alternativa explícitamente permitida por el enunciado de la prueba (ver [Uso y control de IA](#uso-y-control-de-ia)).

## Contenido

- [Arquitectura lógica](#arquitectura-lógica)
- [Estructura modular del backend](#estructura-modular-del-backend-feature-based-architecture)
- [Arquitectura de despliegue](#arquitectura-de-despliegue)
- [Stack tecnológico](#stack-tecnológico)
- [Funcionalidades](#funcionalidades)
- [Set de pruebas](#set-de-pruebas)
- [Uso y control de IA](#uso-y-control-de-ia)
- [Puesta en marcha](#puesta-en-marcha)
- [Scripts y pruebas](#scripts-y-pruebas)
- [Integración continua](#integración-continua)
- [Caso de descubrimiento](#caso-de-descubrimiento)
- [Entrega](#entrega)
- [Documentación](#documentación)

## Arquitectura lógica

```mermaid
flowchart LR
    U([Usuario]) -->|lenguaje natural| FE[Frontend React<br/>Vite + Tailwind]
    FE -->|HTTP /api/v1/*<br/>rutas relativas| API[Backend Express<br/>Node.js + TypeScript]
    API --> VAL[Validación Zod<br/>schemas estrictos]
    VAL --> ORD[Interpretación de pedidos<br/>ai-parser]
    ORD --> BUS[Servicios de negocio<br/>borrador · ITBIS · numeración]
    BUS --> SIM[Servicio externo<br/>simulado]
    BUS --> PRISMA[Prisma ORM]
    PRISMA --> PG[(PostgreSQL<br/>Neon)]
    SIM --> PG
    API -->|borrador / estados| FE
```

Flujo de una factura, de extremo a extremo:

1. El usuario escribe el pedido en **Nuevo pedido**; el frontend envía `POST /api/v1/orders` con `rawText` e `Idempotency-Key`.
2. La API valida la entrada (Zod estricto, límite de body 100 KB), ejecuta el **parser de interpretación** y clasifica el resultado: borrador completo, aclaración pendiente, contenido bloqueado o error de parseo.
3. Si hay borrador, se crea en **una sola transacción**: orden + cliente + factura `DRAFT` + líneas, con totales calculados en servidor (`calculateInvoiceTotals`, ITBIS 18 %).
4. La persona **revisa y corrige** el borrador (`PATCH` con `expectedVersion` — control de concurrencia).
5. Al **confirmar**, se detectan posibles duplicados (30 días), se asigna el número consecutivo (`InvoiceCounter` transaccional) y la factura pasa a `CONFIRMED`.
6. Al **enviar**, el servicio externo simulado (ledger propio en la misma BD, idempotente por clave externa) responde: aceptada (código de confirmación), rechazada (motivo + corrección + reenvío) o sin respuesta (estado incierto congelado + reintento con la misma clave, sin duplicar).

Capas y responsabilidades:

| Capa | Responsabilidad |
|---|---|
| `apps/web` | UI React, cliente HTTP same-origin, estados de carga/error, idempotencia de envíos |
| `apps/api` | Transporte REST, validación Zod, parser, servicios de negocio, Prisma |
| `packages/shared` | Tipos, esquemas y constantes compartidos (`@dmaia/shared`) |
| `apps/api/prisma` | Esquema y migraciones versionadas de PostgreSQL |

## Arquitectura de despliegue

```mermaid
flowchart LR
    U([Usuario]) -->|HTTPS| VERCEL[Vercel<br/>frontend estático React]
    VERCEL -->|rewrite /api/*<br/>apps/web/vercel.json| RENDER[Render<br/>API Express Node.js]
    RENDER -->|DATABASE_URL pooled<br/>Prisma| NEON[(Neon PostgreSQL<br/>branch production)]
    RENDER --> SIM[Servicio externo<br/>de facturación simulado]
    SIM --> NEON
```

- **Vercel** sirve el build estático de `apps/web` y reescribe `/api/:path*` hacia Render, de modo que el navegador solo habla con un mismo origen (sin CORS ni URL de API expuesta).
- **Render** ejecuta `node apps/api/dist/index.js` como Web Service Free; recibe `DATABASE_URL` (conexión pooled de Neon), `NODE_ENV=production` y `NODE_VERSION=24`.
- **Neon** aloja PostgreSQL Free; las migraciones se aplicaron con la conexión directa (`prisma migrate deploy`) y el runtime usa la pooled.
- El **servicio externo** es una simulación dentro del propio backend (no hay conexión a la DGII): persiste su ledger en Neon.

Detalle del plan y comandos en [docs/development/deployment.md](docs/development/deployment.md).

## Estructura modular del backend (Feature-Based Architecture)

El backend (`apps/api/src`) se organiza **por funcionalidades**: cada feature agrupa su transporte HTTP, lógica de negocio, acceso a datos y contratos en un mismo módulo, en lugar de separar por capas técnicas.

```text
apps/api/src/
  app.ts                  # Aplica middlewares y monta los routers de features
  index.ts                # Arranque del servidor (lee PORT)
  features/
    errors.ts             # Catálogo de DomainError con códigos estables
    ai-parser/            # Interpretación determinista de pedidos (parser puro)
    customers/            # Acceso a clientes (normalización de nombres)
    orders/               # Pedidos: rutas, servicio, repositorio, DTOs
    invoices/             # Facturas: rutas, servicios, repositorio, DTOs, firmas
    external-integration/ # Servicio externo de facturación simulado (ledger)
  lib/
    prisma.ts             # Singleton de PrismaClient
    http/                 # Utilidades HTTP transversales
```

| Módulo | Responsabilidad | Organización interna |
|---|---|---|
| `features/orders` | Ciclo de pedidos: recibe `rawText`, orquesta parser + persistencia, idempotencia HTTP | `orders.routes.ts` (Express) · `orders.service.ts` (orquestación) · `orders.repository.ts` (Prisma) · `http.schemas.ts` / `http.dto.ts` (contratos Zod y serialización) |
| `features/invoices` | Facturas: borrador editable, confirmación con numeración, envío al servicio externo, historial de intentos | `invoices.routes.ts` · `invoices.service.ts` + `confirm.service.ts` + `submission.service.ts` · `invoices.repository.ts` · `invoice-payload.ts` / `invoices.signature.ts` · `schemas.ts` + `http.schemas.ts` + `http.dto.ts` |
| `features/ai-parser` | Parser determinista puro de lenguaje natural → `ParseOrderResult` (sin persistencia ni efectos) | `ai-parser.service.ts` (lógica) · `ai-parser.schemas.ts` (contrato Zod del resultado) |
| `features/customers` | Búsqueda/creación de clientes por nombre normalizado (evita duplicados) | `customers.repository.ts` |
| `features/external-integration` | Simulador del servicio externo de facturación: ledger `SimulatedExternalOperation` con idempotencia por clave externa | `simulator.ts` |
| `features/errors.ts` | Jerarquía `DomainError` con códigos estables (`IDEMPOTENCY_KEY_REUSED`, `INVOICE_NOT_FOUND`, …) que la capa HTTP traduce a status | — |
| `lib/prisma.ts` | Instancia única de `PrismaClient` (compartida en desarrollo, sin fugas en tests) | — |
| `lib/http` | Piezas transversales: `error-handler.ts` (sobre `{error:{code,message}}` sin stack traces), `idempotency-key.ts`, `pagination.ts`, `params.ts` | — |

Reglas implícitas del diseño: las rutas solo hacen transporte y validación; los servicios contienen las reglas de negocio y las transacciones; los repositorios encapsulan Prisma; los schemas Zod se dividen entre contratos de servicio (`schemas.ts`) y contratos HTTP más estrictos (`http.schemas.ts`, que rechazan campos no declarados).

## Stack tecnológico

| Capa | Tecnología (verificada en `package.json` y código) |
|---|---|
| Frontend | React 19 · TypeScript (strict) · Vite 7 · Tailwind CSS 4 · React Router 7 |
| Backend | Node.js 24 · Express 5 · TypeScript · Zod 3 |
| Base de datos | PostgreSQL · Prisma ORM 6.19 |
| Contratos compartidos | `@dmaia/shared` (npm workspace): tipos, esquemas Zod, cálculos monetarios |
| Pruebas | Vitest 3 · Supertest · Playwright · pruebas E2E reales gated |
| Calidad | ESLint 9 · typescript-eslint · Prettier · npm workspaces |
| CI/CD | GitHub Actions (jobs `verify` + `integration` con PostgreSQL efímero) |
| Infraestructura | Vercel (frontend) · Render Free (API) · Neon Free (PostgreSQL) |

## Funcionalidades

- **Landing** con propuesta de valor y CTA, responsive en teléfono y escritorio.
- **Nuevo pedido**: textarea en lenguaje natural con los **8 pedidos de ejemplo del set de pruebas** (literales, en orden). La interpretación la hace siempre el backend; el navegador nunca parsea.
- **Interpretación** con cuatro resultados: borrador con líneas y totales del servidor, aclaración (faltan datos), contenido bloqueado (inyección tratada como dato, sin factura) y error de parseo.
- **Borrador editable**: cliente, modo de ITBIS (más ITBIS / incluido), líneas con cantidad, precio y descuento; vista previa de totales y guardado con control de concurrencia (`expectedVersion`).
- **Confirmación**: resumen de coste, detección de posible duplicado (30 días) con reconocimiento explícito, asignación única del número consecutivo y clave de idempotencia.
- **Envío al servicio externo simulado**: aceptada (código de confirmación), rechazada (motivo visible + corrección y reenvío en operación nueva) y sin respuesta (estado incierto congelado + reintento con la misma clave externa, sin duplicar).
- **Historial de facturas**: filtro por estado en el servidor, búsqueda local sobre lo cargado y paginación acumulativa.

## Set de pruebas

Los 8 pedidos del Excel están como botones de ejemplo en **Nuevo pedido**, en orden y con el texto literal:

- **Casos 1–6 (obligatorios):** Muebles Sol (flujo completo), Ferretería Luna (ITBIS incluido), «por lo de siempre» (aclaración, no produce factura), instrucción de inyección (bloqueada, no produce factura), Colmado Brisa (sin respuesta → reintento aceptado) y Taller Mota (rechazo → corrección → reenvío aceptado).
- **Casos 7–8 (opcionales):** Librería Nube (descuento 10 %) y pedido repetido de Muebles Sol (posible duplicado reconocido).

Los seis casos obligatorios se ejecutaron en el entorno de producción; los resultados están en el Excel de entrega.

## Uso y control de IA

### Estado actual: parser determinista simulado

La interpretación de pedidos **no llama a ningún modelo de lenguaje**. `apps/api/src/features/ai-parser/ai-parser.service.ts` implementa un parser determinista basado en patrones acotados y el normalizador monetario compartido:

- El servidor fuerza `parseSource: "SIMULATED"` en cada orden; el cliente nunca controla el origen del parseo (el enum `AI_API` existe en el esquema pero no es seleccionable por HTTP).
- Los textos del pedido se tratan como **dato no confiable**: `INJECTION_PATTERNS` detecta instrucciones maliciosas y deriva a `BLOCKED_UNSAFE` sin producir factura.
- Los montos se interpretan solo con `normalizeRdAmount` ( RD$ con coma/punto ); cualquier dato ausente deriva a `NEEDS_CLARIFICATION` con preguntas concretas, sin inventar valores.
- Los totales e ITBIS los recalcula siempre el servidor (`calculateInvoiceTotals`, tasa fija 1800 bps): el parser nunca fija importes fiscales.
- Todo resultado es un **borrador revisable** antes de confirmar: la revisión humana es parte obligatoria del flujo.

Esta simulación está permitida explícitamente por el enunciado («si no consigues una API de IA gratuita, simula esa parte y explica cómo la conectarías»).

### Cómo se conectaría una API real (Gemini)

La integración prevista es `apps/api/src/features/ai-parser/` — los contratos (`ParseOrderResult`) ya existen y el esquema admite `parseSource: "AI_API"`. Con **Google Gemini API** (clave gratuita vía Google AI Studio, solo en backend):

1. Añadir un proveedor en `ai-parser/` que envíe `rawText` al modelo pidiendo **salida JSON estructurada** equivalente a `ParseOrderResult`.
2. Validar la respuesta con `parseOrderResultSchema` (Zod) antes de usarla; si falla la validación, la llamada o el JSON es inválido → **fallback al parser determinista**.
3. Mantener la comprobación de `INJECTION_PATTERNS` **antes** de cualquier llamada externa.
4. El servidor sigue recalculando ITBIS e importes: la IA solo propone cliente, líneas y precios unitarios.
5. La clave (`GEMINI_API_KEY` o similar) vive solo en `apps/api` — nunca en el frontend ni en el repo.
6. Marcar `parseSource: "AI_API"` cuando el resultado provenga del modelo real, para trazabilidad.

> Gemini API es una **alternativa futura**, no una integración existente. No se prometen cuotas ni límites concretos: están sujetos a las condiciones vigentes de Google AI Studio.

## Puesta en marcha

```powershell
# 1. Instalar dependencias (todos los workspaces)
npm ci

# 2. Variables de entorno (valores de ejemplo; reemplazar por los reales)
Copy-Item .env.example .env
Copy-Item apps\api\.env.example apps\api\.env

# 3. Generar el cliente de Prisma (no requiere conexión a la BD)
npm run prisma:generate

# 4. Con una PostgreSQL disponible: aplicar migraciones y seed
#    (desde apps/api, con DATABASE_URL válida en apps\api\.env)
cd apps\api
npx prisma migrate deploy
npm run prisma:seed
cd ..\..

# 5. Desarrollo
npm run dev        # frontend + backend juntos
npm run dev:web    # solo frontend -> http://localhost:5173
npm run dev:api    # solo backend  -> http://localhost:3001/api/health
```

En desarrollo, Vite reenvía `/api/*` a `http://localhost:3001`, por lo que el frontend llama rutas relativas `/api/...`.

## Scripts y pruebas

| Comando | Descripción |
|---|---|
| `npm run dev` / `dev:web` / `dev:api` | Desarrollo (ambas apps, solo web, solo API) |
| `npm run build` | Compila shared → api → web |
| `npm run typecheck` | TypeScript `strict` en todo el proyecto |
| `npm run lint` | ESLint |
| `npm run format` / `format:check` | Prettier (escribir / comprobar) |
| `npm run test` | Vitest completo local (unitarias + persistencia si hay BD) |
| `npm run test:unit` | Vitest unitarias (shared + web + API sin BD) |
| `npm run test:integration` | Persistencia contra PostgreSQL (requiere BD + migración aplicada) |
| `npm run test:e2e` | Playwright (instalá el navegador una vez con `npx playwright install chromium`) |
| `npm run prisma:generate` | Genera el cliente de Prisma |
| `npm run prisma:migrate` | `prisma migrate dev` (solo desarrollo local con BD; en producción y CI se usa `migrate deploy`) |
| `npm run prisma:seed` | Seed idempotente del contador de facturas |

### E2E reales (opcional, gated)

La mayoría de los specs E2E mockean la red en el borde (`page.route`). Los specs `*-real.spec.ts` corren contra la API y PostgreSQL reales cuando `DMAIA_REAL_API=1`: requieren la API levantada (`npm run dev:api` o `node apps/api/dist/index.js`) y una base **desechable recién migrada y sembrada** (el contador debe partir de 1 para que los números sean deterministas).

## Integración continua

- **CI (GitHub Actions, `.github/workflows/ci.yml`)** en cada push/PR a `main`: job `verify` (Node 24: Prisma generate/validate, typecheck, lint, format check, build y pruebas unitarias) y job `integration` (PostgreSQL efímero como servicio: `migrate deploy`, seed y pruebas de persistencia).
- **Ramas:** trabajo en ramas `feature/<etapa>-<slug>` o `chore/<tema>` desde `main`; nunca commits directos a `main`.
- **Pull Requests:** cada rama se fusiona vía PR (revisión del diff + CI en verde) con *merge commit* y borrado de la rama al fusionar. La rama `main` está protegida (PR obligatorio, ambos checks de CI obligatorios en modo *strict*, sin force-push).

## Caso de descubrimiento

Caso adicional fuera del set de pruebas que reveló un fallo y su resolución:

**Pérdida silenciosa de ediciones al confirmar o reenviar una factura.** En la auditoría de la etapa B7.3 se detectó que un usuario podía abrir una factura en borrador, modificar líneas o el cliente **sin guardar** y pulsar «Confirmar» (o «Reenviar» tras un rechazo): la respuesta del servidor recargaba la factura y descartaba las ediciones locales sin aviso — pérdida de trabajo del usuario. Ninguno de los ocho casos de la plantilla combina edición sin guardar con una acción del ciclo de vida.

La corrección (`d7ff7e2`, PR #17) deshabilita la confirmación y todo el formulario mientras existan cambios sin guardar («guarda primero para confirmar»), y bloquea la edición durante todo el ciclo de vida — guardar, confirmar, enviar y reintentar, incluido el reenvío de facturas REJECTED. Tests E2E de regresión en `tests/e2e/invoice-lifecycle.spec.ts` («borrador con cambios sin guardar: no se puede confirmar hasta guardar», «REJECTED con cambios sin guardar: el reenvío exige guardar primero») y `tests/e2e/invoice-detail.spec.ts`.

**Hallazgo adicional del mismo PR:** race condition en la paginación del listado — una respuesta de «Cargar más» en vuelo podía contaminar el listado tras cambiar de filtro y dejar el indicador de carga bloqueado. Se corrigió descartando respuestas antiguas por secuencia y liberando la guardia de acciones (`ace9fdb`), con tests E2E en `tests/e2e/invoice-list.spec.ts`.

### Nota para el video — error detectado en el parser

Para el video de demostración (requisito «un error que cometió la IA, cómo lo notaste y cómo lo corregiste») se usa un caso real del componente de interpretación: al escribir un precio informal con coma de miles, p. ej. `RD$1,500`, el parser simulaba una advertencia `AMBIGUOUS_AMOUNT` («monto ambiguo») aunque la coma **es** el separador de miles convencional en RD$/en-US y el monto se interpretaba correctamente — solo el punto (`RD$1.500`) es genuinamente ambiguo. La corrección (`b40b636`, PR #12) limita la advertencia al punto y añade pruebas en `packages/shared/src/money/normalize-rd-amount.test.ts` y las suites de `ai-parser`/`orders`. Se recuerda que el parser es **simulado y determinista** (no un LLM): el enunciado permite esta alternativa cuando no hay API de IA gratuita, y la integración futura con Gemini API está descrita en la sección de IA.

## Entrega

| Entregable | Estado |
|---|---|
| Aplicación publicada | ✅ En producción (ver [Enlaces](#enlaces)) |
| Repositorio público | ✅ GitHub, sin secretos ni datos reales |
| Excel del set de pruebas con resultados | ✅ Los 6 casos obligatorios ejecutados en producción |
| Video de demostración (5–8 min, «No listado») | ✅ [Ver demostración en YouTube](https://youtu.be/Q5JINXUCrRo) |

## Documentación

- [Visión general del sistema](docs/architecture/system-overview.md)
- [Diseño de base de datos (definitivo Etapa 2.1)](docs/architecture/database-design.md)
- [Diseño de la API](docs/architecture/api-design.md)
- [Decisiones arquitectónicas (ADR)](docs/architecture/architecture-decisions.md)
- [Instalación y configuración](docs/development/setup.md)
- [Estrategia de pruebas](docs/development/testing.md)
- [Despliegue y GitHub](docs/development/deployment.md)
- [Uso de IA](docs/ai/ai-usage.md) · [Registro de mandatos a la IA](docs/ai/prompts-log.md)

## Instrucciones principales dadas a la IA

1. Auditoría previa de solo lectura y aprobación humana antes de crear nada.
2. Trabajo por etapas aprobadas: inicialización → diseño de datos/contratos (idempotencia, concurrencia, numeración) → persistencia → frontend → ciclo de vida de facturas, sin funcionalidades fuera de alcance, sin SQLite, sin Docker como requisito, sin secretos y sin publicar hasta la etapa de entrega.
3. Verificar cada etapa con comandos reales (build, tipos, lint, pruebas, validación de Prisma, hashes) y reportar errores sin ocultarlos.
4. Correcciones de auditoría con pruebas de regresión E2E específicas antes de fusionar.

Detalle en [docs/ai/prompts-log.md](docs/ai/prompts-log.md).

## Notas

- Nunca commitees `.env` (ya ignorado por Git): solo se versiona `.env.example`.
- Los documentos originales de la prueba (PDF y Excel del set de pruebas) se conservan **solo localmente** y están excluidos del repositorio por decisión del autor (ver `.gitignore`).
