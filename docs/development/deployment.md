# Publicación en GitHub y estrategia de despliegue

> **Estado: preparación local lista; el repositorio remoto AÚN NO existe y no se ha hecho push.**
> Esta etapa deja el historial limpio (sin documentos originales ni datos sensibles, autoría con email *noreply*), el CI configurado y el flujo de ramas/PR definidos. La creación del repo público, el primer push y la protección de `main` quedan pendientes de autorización expresa.

## Requisitos de la entrega (según el enunciado)

- Código en un repositorio **público de GitHub**, sin claves ni datos reales.
- Enlace al programa publicado en un servicio gratuito; si no se logra, explicar por qué.
- README con los pasos para ejecutarla y las instrucciones principales dadas a la IA.
- Video en YouTube «No listado» (5–8 minutos) y envío del Excel del set de pruebas completado.

## Decisiones para la publicación

- **Repositorio público** (cuando se autorice): `dmaia-fullstack-technical-assessment`.
- **Documentos originales excluidos del historial público:** el PDF y el Excel de la prueba se conservan solo en local (ignorados vía `.gitignore`) y se retiraron del historial reescribiéndolo antes del primer push. El Excel *completado* de entrega se envía por correo, no por el repo.
- **Autoría:** commits con el email *noreply* de la cuenta de GitHub (`<id>+<usuario>@users.noreply.github.com`), configurado a nivel local del repo. El commit inicial fue reescrito con esa autoría conservando mensaje, fecha y contenido restante.
- **Sin secretos:** nunca `.env` (ignorado); solo `.env.example` con valores ficticios. En CI no se usan secrets: la PostgreSQL de pruebas es efímera.

## Flujo de trabajo con ramas y Pull Requests

1. Rama de trabajo desde `main`: `feature/<etapa>-<slug>` (también `fix/…`, `chore/…`).
2. Commits pequeños en la rama; push de la rama (nunca directo a `main`).
3. Pull Request hacia `main` con descripción de cambios, alcance y verificación realizada.
4. CI en verde obligatorio; revisión del diff antes de fusionar.
5. Fusión con *merge commit* (práctica real verificada en los PR #1–#3; no se usó squash) y borrado de la rama de trabajo al fusionar.
6. Protección de `main` (**activa** desde la creación del repo): PR obligatorio, ambos checks de CI obligatorios en modo *strict*, sin force-push ni borrado.

## GitHub Actions (`.github/workflows/ci.yml`)

Disparado en cada push y PR contra `main` (Node 24, caché npm, concurrencia con cancelación):

| Job | Pasos |
|---|---|
| `verify` | `npm ci` → Prisma generate/validate → typecheck → lint → format check → build → `test:unit` |
| `integration` | Servicio PostgreSQL temporal (`postgres:17-alpine`, credenciales efímeras del workflow, healthcheck `pg_isready`) → `prisma migrate deploy` → `prisma db seed` → `test:integration` (persistencia) |

Notas: en CI se usa `prisma migrate deploy` (aplica migraciones versionadas, no `migrate dev` interactivo). La migración inicial existe en `apps/api/prisma/migrations/` (generada offline en la Etapa 3) y ya está **aplicada en la PostgreSQL local del proyecto y en la efímera de CI** (Etapa 4 · B0, con `DATABASE_URL` local válida en `apps/api/.env`, nunca versionada).

## Despliegue de la aplicación (plan aprobado — USD $0/mes)

Arquitectura objetivo: **Vercel Hobby** (frontend estático) + **Render Free** (API Node) + **Neon Free** (PostgreSQL). Sin tarjetas, sin facturación automática; se aceptan cold starts y cuotas de los planes gratuitos. Render y Neon son proveedores definitivos.

### Conexión frontend ↔ API (mismo origen)

El cliente HTTP (`apps/web/src/lib/api/client.ts`) llama siempre a rutas relativas `/api/v1/...`; no usa `VITE_API_BASE_URL`. Por tanto el frontend se sirve desde Vercel y `/api/*` se reescribe hacia Render con `apps/web/vercel.json`, de modo que la llamada es **same-origin**: no hace falta CORS ni exponer la URL de la API en el bundle. La URL real de Render se escribe en `vercel.json` (o en el dashboard de Vercel) cuando el servicio exista — hoy es un placeholder documentado.

### Base de datos — Neon (rama `demo`)

1. Crear proyecto Neon (plan Free) y una **branch `demo`** para los datos de demostración. Para las pruebas E2E de los casos obligatorios se creará una **branch Neon independiente** (p. ej. `e2e`) — nunca se mezclarán datos.
2. En Neon dashboard → Connect, copiar dos cadenas del mismo branch:
   - **Pooled** (host con sufijo `-pooler`): es la `DATABASE_URL` de runtime de la API en Render (el pooler de Neon es compatible con el pool de conexiones de Prisma).
   - **Directa** (host sin `-pooler`): se usa **solo** para migraciones y seed, pasándola como `DATABASE_URL` del comando (el `schema.prisma` no tiene `directUrl`: hacerlo obligatorio rompería `prisma generate`/`validate` en CI y en cualquier `.env` local sin la variable — verificado con Prisma 6.19.3).

### Migraciones y seed (manual, una vez por entorno)

```bash
# Desde la raíz del repo, con la conexión DIRECTA de Neon en DATABASE_URL:
cd apps/api
DATABASE_URL="postgresql://<usuario>:<clave>@<host-directo>.neon.tech/<bd>?schema=public&sslmode=require" \
  npx prisma migrate deploy
DATABASE_URL="postgresql://<usuario>:<clave>@<host-directo>.neon.tech/<bd>?schema=public&sslmode=require" \
  npm run prisma:seed
```

- `migrate deploy` aplica las migraciones versionadas de `apps/api/prisma/migrations/` (nunca `migrate dev` en producción).
- `prisma:seed` solo crea la fila `InvoiceCounter(id=1)`; es idempotente y no pisa datos. **Sin ella, la confirmación de facturas falla** con `INVOICE_COUNTER_MISSING`.
- En Windows/PowerShell la sintaxis es `$env:DATABASE_URL="..."; npx prisma migrate deploy`.
- Orden seguro por release: aplicar migraciones **antes** de desplegar la API cuando el cambio de esquema sea aditivo (las migraciones actuales lo son).

### Backend — Render Free (Web Service)

- Repo GitHub conectado; Root Directory: `apps/api` si Render lo permite con install desde raíz, o raíz del monorepo con comandos ajustados (ver "Comandos desde la raíz" abajo).
- **Build Command**: `npm ci && npm run build -w @dmaia/shared && npm run build -w @dmaia/api`
- **Start Command**: `node apps/api/dist/index.js` (equivale a `npm run start -w @dmaia/api`)
- **Health Check Path**: `/api/health` (devuelve `{status:"ok"}` sin tocar la BD — verifica proceso, no datos).
- **Variables de entorno**: `NODE_ENV=production`, `PORT` (la inyecta Render; la app ya la lee), `DATABASE_URL` = pooled de Neon. `DIRECT_URL` no es necesaria en Render (las migraciones se ejecutan manual/local).
- Node: fijar `NODE_VERSION=24` (CI usa 24; `engines` exige ≥20.19).

### Frontend — Vercel Hobby

- Proyecto conectado al repo; **Root Directory**: `apps/web`; Framework: Vite.
- **Install Command**: `cd ../.. && npm ci` (workspaces: las dependencias raíz y `@dmaia/shared` solo se instalan desde la raíz).
- **Build Command**: `cd ../.. && npm run build -w @dmaia/shared && npm run build -w @dmaia/web` (shared debe compilarse antes: web/api resuelven `@dmaia/shared` a `dist/`).
- **Output Directory**: `dist` (relativo a `apps/web`; Vite ya emite ahí).
- Sin variables de entorno obligatorias. Rewrite `/api/:path*` → `https://<api>.onrender.com/api/:path*` en `vercel.json` o en el dashboard.
- Hobby no permite uso comercial; esta entrega es una prueba técnica sin ánimo de lucro. Si las condiciones cambiaran, alternativas gratuitas sin restricción equivalente: **Cloudflare Pages** o **Netlify Free**.

### Comandos desde la raíz del monorepo (verificación)

| Propósito | Comando |
|---|---|
| Build completo (shared → api → web) | `npm run build` |
| Build solo web | `npm run build:web` (requiere `npm run build:shared` previo) |
| Build solo api | `npm run build:api` (idem) |
| Arranque api (tras build) | `npm run start -w @dmaia/api` → `node apps/api/dist/index.js` |
| Prisma generate | `npm run prisma:generate` (= `prisma generate` en `apps/api`) |

### Limitaciones de los planes gratuitos (verificar vigencia al desplegar)

- **Render Free**: el servicio se suspende tras ~15 min sin tráfico → cold start de ~30-60 s en el primer request; ~750 h/mes de instancia; RAM 512 MB; un web service free por cuenta.
- **Neon Free**: compute con scale-to-zero (cold start de BD ~1 s), ~0.5 GB storage por branch/proyecto, cuotas de branches y proyectos limitadas.
- **Vercel Hobby**: uso no comercial, límites de ancho de banda y builds.
- Coste total estimado: **USD $0/mes**.

## Comandos de publicación (ejecutados en la publicación inicial)

```powershell
# 1. Crear el repositorio público y empujar main (solo con autorización)
gh repo create dmaia-fullstack-technical-assessment --public `
  --description "Prueba técnica DMAIA AI Solutions — facturación asistida por IA" `
  --source=. --remote=origin --push

# 2. Rama de trabajo con los cambios de las Etapas 2–3 + esta preparación
git switch -c feature/etapa-2-3-diseno-y-persistencia
git add .github docs apps/api/prisma apps/api/src/persistence.test.ts apps/api/package.json package.json .gitignore README.md
git commit -m "feat: diseño definitivo, persistencia y CI"
git push -u origin feature/etapa-2-3-diseno-y-persistencia

# 3. Pull Request y fusión (tras CI en verde)
gh pr create --base main --title "Etapas 2–3: diseño, persistencia y CI" --body "..."
gh pr merge --merge --delete-branch

# 4. Proteger main (ya aplicada vía API): PR obligatorio + checks obligatorios + sin force-push
```

## Checklist antes del primer push

- [x] Historial sin documentos originales ni datos sensibles (verificado).
- [x] Autoría *noreply* en el commit inicial y en la config local.
- [x] `.env` y artefactos (`node_modules`, `dist`, `.cache`) ignorados.
- [x] CI definido (`verify` + `integration`) y validado localmente en lo posible.
- [x] Crear el repo remoto y pushear `main` (repo público creado; PRs #1–#3 fusionados con merge commits).
- [x] Aplicar la migración en una PostgreSQL local real y correr `test:integration` en local (Etapa 4 · B0/B2: 24 casos en verde).
- [x] Activar la protección de `main`.
- [ ] Despliegue gratuito + video + envío del Excel (etapa de entrega).
