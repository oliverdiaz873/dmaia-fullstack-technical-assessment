# Registro de decisiones arquitectónicas (ADR)

> Decisiones tomadas en la **Etapa 1** (inicialización) y la **Etapa 2.1** (diseño de datos y contratos, aprobado). Cada entrada indica contexto, decisión y alternativas consideradas. Las decisiones de etapas posteriores se agregarán aquí.

## ADR-001 — Monorepo con npm workspaces

- **Contexto:** La prueba pide frontend y backend en un mismo repositorio de GitHub, con tipos/contratos compartidos.
- **Decisión:** Monorepo con npm workspaces: `apps/web`, `apps/api`, `packages/shared`. Dos aplicaciones independientes, sin microservicios.
- **Alternativas:** Repositorios separados (duplica setup y contratos); monorepo con Turborepo/pnpm (más herramientas de las necesarias para este alcance).

## ADR-002 — Stack base

- **Contexto:** El enunciado sugiere React, TypeScript, Node.js y PostgreSQL; permite además cualquier stack que la persona justifique.
- **Decisión:** React + TypeScript + Vite + Tailwind CSS (frontend); Node.js + Express + TypeScript + Zod (backend); PostgreSQL + Prisma ORM (persistencia); Vitest y Playwright (pruebas). TypeScript en `strict` en todo el proyecto. Versiones estables y compatibles entre sí, fijadas por rangos (caret) en cada `package.json`.
- **Alternativas:** SQLite (permitido por el enunciado, pero se opta por PostgreSQL por ser la sugerencia principal y por Prisma); Docker como requisito (descartado en esta etapa).

## ADR-003 — Arquitectura feature-based, sin patrones complejos

- **Contexto:** Se necesita orden y separación de responsabilidades sin sobrediseñar una prueba de 4–5 horas.
- **Decisión:** Organización por funcionalidades en frontend y backend; presentación/lógica/datos separados; persistencia en repositorios; contratos compartidos en `packages/shared`. Sin Clean Architecture, CQRS ni microservicios.
- **Alternativas:** Arquitectura por capas técnicas plana (`components/`, `services/` globales) — se mezcla más fácil la lógica entre features.

## ADR-004 — Documentos originales intactos en `docs/`

- **Contexto:** La estructura documental deseada contemplaba `docs/original/`, pero también se indicó no mover ni duplicar los originales si ya están en `docs/`.
- **Decisión:** Se conservan en `docs/` con sus nombres originales: `Prueba técnica - Pasante Full Stack.pdf` y `Set de pruebas - Pasante Full Stack.xlsx`. Las referencias en la documentación usan esos nombres.

## ADR-005 — Numeración al confirmar con contador transaccional (Etapa 2.1)

- **Contexto:** El número debe asignarse una vez, conservarse en correcciones y reintentos, y no consumirse en borradores ni en intentos fallidos de confirmación.
- **Decisión:** Asignación **al confirmar**, con incremento atómico de la fila única `InvoiceCounter` dentro de la misma transacción que pasa la factura a `CONFIRMED` (validaciones y chequeo de duplicado antes de incrementar), más `Invoice.number @unique`. La numeración cubre facturas **confirmadas** (aceptadas, rechazadas o inciertas conservan su número).
- **Alternativas:** `SEQUENCE` de PostgreSQL — `nextval` no revierte en rollback (huecos); asignar al aceptar — una factura rechazada quedaría sin número identity y la corrección no podría "conservar" ninguno; numerar en borrador — quemaría números en documentos nunca confirmados.

## ADR-006 — Idempotencia externa por operación lógica + ledger del simulador (Etapa 2.1)

- **Contexto:** Si el servicio externo recibe la solicitud pero la respuesta se pierde, un reintento debe obtener el resultado original sin reprocesar ni duplicar la aceptación.
- **Decisión:** Tres mecanismos separados: (1) id interno de cada intento físico (`ExternalAttempt.id`), (2) clave de **operación lógica** estable entre reintentos (`ext_<nº>_op<n>`, misma + mismo payload = replay del resultado; misma + payload distinto = conflicto; corrección post-rechazo = operación y clave nuevas), (3) clave HTTP del cliente por solicitud (replay devuelve lo ya creado). El simulador persiste su propio ledger por clave externa (`SimulatedExternalOperation`, outcome inmutable) en la misma BD de demo; la recuperación de `PENDING` viejos consulta ese ledger antes de reenviar y congela si es indeterminado. Llamada externa siempre fuera de transacción, con el intento `PENDING` persistido antes. Las claves HTTP del cliente son opcionales en el contrato (el servidor nunca las inventa; sin header no hay dedup HTTP) y obligatorias por disciplina del cliente web, con alcance global por endpoint en `POST /api/orders` y por factura en `submit` (precisado en la Etapa 2.2). La concurrencia sobre una misma clave externa se garantiza en capas: bloqueo de factura + guarda `PENDING` en la app, mutex por clave en el simulador, y PK única del ledger como commit atómico (database-design §6.3).
- **Alternativas:** Clave única por intento (rompe la garantía ante respuesta perdida); ledger solo en memoria (se pierde al reiniciar: la recuperación quedaría indeterminada); job asíncrono con colas (sobrediseño para la demo; el envío sincrónico fue aprobado).

## ADR-007 — Decisiones de dominio del MVP (Etapa 2.1, aprobadas)

- **Cantidad:** `Int` siempre positiva, sin fraccionarios (limitación declarada).
- **Descuento:** por línea, en puntos básicos. **ITBIS:** 18 % en bps, redondeo half-up a nivel factura con enteros; dinero solo en centavos.
- **Duplicados:** detección por firma con ventana de 30 días; advertencia + reconocimiento explícito al confirmar; jamás bloqueo automático de una recompra legítima.
- **Clientes:** entidad `Customer` mínima (`find-or-create` por nombre normalizado) + `customerNameSnapshot` transaccionalmente consistente en cada PATCH.
- **Aclaraciones:** orden nueva con el texto aclarado; el `rawText` original jamás se modifica.
- **Simulador:** reglas deterministas por contenido, transparentes (sin fingir integración con la DGII). **Envío:** sincrónico con persistencia previa del intento. **Sin eliminación** de facturas en el MVP (`Restrict` donde hay historial).

## Pendiente de decisión (etapas posteriores)

- Proveedor de IA real vs. parser simulado determinista (y su interfaz) — implementación, no diseño de datos.
- Destino de despliegue gratuito del frontend y la API.
- Estrategia exacta del servicio externo simulado por caso del set de pruebas — reglas ya diseñadas en `database-design.md` §9; su codificación es de la etapa de implementación.
