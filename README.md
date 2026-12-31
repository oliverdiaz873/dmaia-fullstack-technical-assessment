# DMAIA AI Solutions — Prueba técnica: Pasante Desarrollador Full Stack con IA

Aplicación web de **facturación asistida por IA**: una persona escribe un pedido en lenguaje natural (como por WhatsApp), la aplicación interpreta el cliente, los productos y los montos para armar un borrador de factura; la persona lo revisa y corrige; al confirmar se calcula el ITBIS (18 %), se asigna un número consecutivo, se guarda en la base de datos y se envía a un **servicio externo simulado** que acepta, rechaza o no responde.

> **Estado actual (Etapa 1 — inicialización):** solo está preparada la arquitectura, las configuraciones y la documentación inicial. Todavía **no** hay funcionalidades de negocio (pedidos, parser de IA, facturas, integración externa ni modelos de base de datos). El diseño de la base de datos y el desarrollo funcional continúan en etapas posteriores, pendientes de aprobación.

## Estructura del proyecto

Monorepo con npm workspaces y arquitectura por funcionalidades (feature-based):

```text
apps/
  web/                  # Frontend: React + TypeScript + Vite + Tailwind CSS (:5173)
  api/                  # Backend: Node.js + Express + TypeScript + Zod (:3001)
    prisma/schema.prisma # Prisma + PostgreSQL (sin modelos todavía)
packages/
  shared/               # Tipos, esquemas Zod, contratos y constantes compartidos
docs/
  Prueba técnica - Pasante Full Stack.pdf        # Documento original (intacto)
  Set de pruebas - Pasante Full Stack.xlsx       # Set de pruebas original (intacto)
  architecture/         # Visión del sistema, BD (propuesta), API y decisiones (ADR)
  development/          # Setup, pruebas y despliegue
  ai/                   # Uso de IA y registro de mandatos
tests/
  e2e/                  # Pruebas end-to-end con Playwright
```

## Requisitos

- Node.js ≥ 20.19 (probado con v24.x) y npm ≥ 10
- Git
- PostgreSQL: necesario recién cuando se implemente la base de datos (etapa posterior). En esta etapa Prisma solo genera el cliente; no hay conexión verificada ni migraciones.

## Puesta en marcha

```powershell
# 1. Instalar dependencias (todos los workspaces)
npm install

# 2. Variables de entorno (ejemplo; reemplazar valores)
Copy-Item .env.example .env
Copy-Item apps\api\.env.example apps\api\.env

# 3. Generar el cliente de Prisma (no requiere conexión a la BD)
npm run prisma:generate

# 4. Desarrollo
npm run dev        # frontend + backend juntos
npm run dev:web    # solo frontend -> http://localhost:5173
npm run dev:api    # solo backend  -> http://localhost:3001/api/health
```

En desarrollo, Vite reenvía `/api/*` a `http://localhost:3001`.

## Scripts

| Comando | Descripción |
|---|---|
| `npm run dev` / `dev:web` / `dev:api` | Desarrollo (ambas apps, solo web, solo API) |
| `npm run build` | Compila shared → api → web |
| `npm run typecheck` | TypeScript `strict` en todo el proyecto |
| `npm run lint` | ESLint |
| `npm run format` / `format:check` | Prettier (escribir / comprobar) |
| `npm run test` | Vitest: shared + api + web |
| `npm run test:integration` | Vitest solo en la API (HTTP con supertest) |
| `npm run test:e2e` | Playwright (instalá el navegador una vez con `npx playwright install chromium`) |
| `npm run prisma:generate` | Genera el cliente de Prisma |
| `npm run prisma:migrate` | Migraciones — **no ejecutar hasta aprobar el diseño de BD** |

## Documentación

- [Visión general del sistema](docs/architecture/system-overview.md)
- [Diseño de base de datos (propuesta pendiente)](docs/architecture/database-design.md)
- [Diseño de la API](docs/architecture/api-design.md)
- [Decisiones arquitectónicas (ADR)](docs/architecture/architecture-decisions.md)
- [Instalación y configuración](docs/development/setup.md)
- [Estrategia de pruebas](docs/development/testing.md)
- [Estrategia de despliegue](docs/development/deployment.md)
- [Uso de IA](docs/ai/ai-usage.md) · [Registro de mandatos a la IA](docs/ai/prompts-log.md)

## Instrucciones principales dadas a la IA (OpenCode)

1. Auditoría previa de solo lectura y aprobación humana antes de crear nada.
2. Inicialización por etapas: primero estructura/configuración/documentación, sin funcionalidades de negocio, sin SQLite, sin Docker como requisito, sin secretos y sin modificar los documentos originales.
3. Verificar cada etapa con comandos reales (build, tipos, lint, pruebas, Prisma, hashes) y reportar errores sin ocultarlos.

Detalle en [docs/ai/prompts-log.md](docs/ai/prompts-log.md).

## Notas

- Nunca commitees `.env` (ya ignorado por Git): solo se versiona `.env.example`.
- Todavía no existe repositorio remoto ni publicación: eso corresponde a la etapa de entrega.
