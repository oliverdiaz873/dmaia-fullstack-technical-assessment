# Descripción general del sistema

> **Estado: Etapas 1–3 completadas (arquitectura, diseño de datos y persistencia).**
> Funcionalidades de negocio **pendientes de la Etapa 4**: hoy solo están implementados el esqueleto web (página inicial), `GET /api/health` y la capa de persistencia con sus pruebas.

## Componentes

| Componente | Ruta | Responsabilidad |
|---|---|---|
| Frontend web | `apps/web` | Interfaz de usuario (React + TypeScript + Vite + Tailwind CSS). Aplicación independiente dentro del monorepo. Hoy: esqueleto con página inicial mínima (responsive); las features de pedidos/facturas se implementan en la Etapa 4. |
| Backend API | `apps/api` | API REST (Express + TypeScript + Zod). Expone `/api/health` (único endpoint implementado; el resto de contratos está diseñado en `api-design.md` para la Etapa 4). |
| Paquete compartido | `packages/shared` | Tipos, esquemas Zod, contratos y constantes compartidos entre frontend y backend para no duplicar definiciones. |
| Base de datos | PostgreSQL vía Prisma ORM | Esquema de 7 modelos con migración inicial (incluye restricciones CHECK) y seed del contador. La migración se aplicó y probó en la PostgreSQL efímera de CI; en local sigue **pendiente de aplicar** por falta de credenciales en el entorno (ver `database-design.md`). |
| CI | `.github/workflows/ci.yml` | GitHub Actions: job `verify` (Prisma, tipos, lint, formato, build, unitarias) y job `integration` (PostgreSQL temporal: migraciones + seed + persistencia). |
| Documentos originales | `docs/` (solo local) | PDF de la prueba y Excel del set de pruebas conservados únicamente en local (ignorados por Git), **excluidos del repositorio público**. |

## Comunicación

```text
Navegador ──▶ apps/web (Vite, :5173)
                 │  fetch a rutas /api/* (proxy de Vite en desarrollo)
                 ▼
              apps/api (Express, :3001)
                 │
                 ▼  Prisma (7 modelos; migración aplicada en CI, pendiente en local)
              PostgreSQL
```

- En desarrollo, Vite reenvía `/api` a `http://localhost:3001` (ver `apps/web/vite.config.ts`), así el frontend no necesita CORS ni URL absoluta.
- El servicio externo de facturación y el parser de IA serán módulos simulados dentro del propio backend (Etapa 4), sin llamadas a la DGII ni a proveedores reales todavía.

## Organización por funcionalidades (feature-based)

- Frontend (`apps/web/src/features/`): `landing`, `orders`, `invoices`, `integrations`. Elementos comunes en `components/ui`, `components/layout`, `hooks`, `lib`, `styles` y `app/` (router y providers).
- Backend (`apps/api/src/features/`): `customers` (búsqueda/creación — B2), `orders`, `ai-parser`, `invoices`, `external-integration`. Cada feature agrupará routes/controllers/services/repositories/schemas/types/tests según se necesite.
- Reglas: presentación, lógica de negocio y acceso a datos separados; sin lógica de negocio en controladores; persistencia encapsulada en repositorios; sin dependencias circulares ni abstracciones innecesarias.
- Persistencia compartida: contratos y constantes entre apps en `packages/shared` (p. ej. `APP_NAME`); los esquemas Zod de dominio se agregarán ahí en la Etapa 4.
