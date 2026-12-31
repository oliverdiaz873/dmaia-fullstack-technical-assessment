# Registro de decisiones arquitectónicas (ADR)

> Decisiones tomadas en la **Etapa 1** (inicialización). Cada entrada indica contexto, decisión y alternativas consideradas. Las decisiones de etapas posteriores se agregarán aquí.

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

## Pendiente de decisión (etapas posteriores)

- Proveedor de IA real vs. parser simulado determinista (y su interfaz).
- Diseño final de BD: entidades, numeración consecutiva e idempotencia (ver `database-design.md`).
- Destino de despliegue gratuito del frontend y la API.
- Estrategia exacta del servicio externo simulado por caso del set de pruebas.
