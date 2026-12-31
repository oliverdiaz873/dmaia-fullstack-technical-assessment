# Descripción general del sistema

> **Estado: plantilla inicial — Etapa 1 (solo estructura).**
> Describe la arquitectura preparada; las funcionalidades de negocio aún no están implementadas.

## Componentes

| Componente | Ruta | Responsabilidad |
|---|---|---|
| Frontend web | `apps/web` | Interfaz de usuario (React + TypeScript + Vite + Tailwind CSS). Aplicación independiente dentro del monorepo. |
| Backend API | `apps/api` | API REST (Express + TypeScript + Zod). Expone `/api/health` (único endpoint en esta etapa). |
| Paquete compartido | `packages/shared` | Tipos, esquemas Zod, contratos y constantes compartidos entre frontend y backend para no duplicar definiciones. |
| Base de datos | PostgreSQL vía Prisma ORM | Persistencia. Prisma está configurado (generador + `DATABASE_URL`), **sin modelos ni conexión verificada en esta etapa**. |
| Documentos originales | `docs/` (raíz) | PDF de la prueba y Excel del set de pruebas, intactos y en su ubicación original. |

## Comunicación

```text
Navegador ──▶ apps/web (Vite, :5173)
                 │  fetch a rutas /api/* (proxy de Vite en desarrollo)
                 ▼
              apps/api (Express, :3001)
                 │
                 ▼  (pendiente: diseño de BD, etapa 2)
              PostgreSQL (Prisma)
```

- En desarrollo, Vite reenvía `/api` a `http://localhost:3001` (ver `apps/web/vite.config.ts`), así el frontend no necesita CORS ni URL absoluta.
- El servicio externo de facturación y el parser de IA serán módulos simulados dentro del propio backend (etapas posteriores), sin llamadas a la DGII ni a proveedores reales todavía.

## Organización por funcionalidades (feature-based)

- Frontend (`apps/web/src/features/`): `landing`, `orders`, `invoices`, `integrations`. Elementos comunes en `components/ui`, `components/layout`, `hooks`, `lib`, `styles` y `app/` (router y providers).
- Backend (`apps/api/src/features/`): `orders`, `ai-parser`, `invoices`, `external-integration`. Cada feature agrupará routes/controllers/services/repositories/schemas/types/tests según se necesite.
- Reglas: presentación, lógica de negocio y acceso a datos separados; sin lógica de negocio en controladores; persistencia encapsulada en repositorios; sin dependencias circulares ni abstracciones innecesarias.
