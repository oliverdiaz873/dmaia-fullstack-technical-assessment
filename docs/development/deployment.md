# Publicación en GitHub y estrategia de despliegue

> **Estado real (actualizado tras B7.3):** el repositorio público **ya existe**, el primer push se realizó y `main` contiene toda la aplicación (B7.3 fusionada vía PRs #13, #14, #15 y #17). La protección de `main` está activa y el CI corre en cada PR.
> **Pendiente:** el despliegue gratuito de la aplicación (Frontend + API + base de datos) y los entregables de la prueba (video, Excel completado). Nada de lo descrito en "Comandos de publicación" debe volver a ejecutarse — esa sección es un registro histórico.

## Requisitos de la entrega (según el enunciado)

- Código en un repositorio **público de GitHub**, sin claves ni datos reales. ✅ Cumplido.
- Enlace al programa publicado en un servicio gratuito; si no se logra, explicar por qué. ⏳ Pendiente (plan abajo).
- README con los pasos para ejecutarla y las instrucciones principales dadas a la IA. ✅ Actualizado.
- Video en YouTube «No listado» (5–8 minutos) y envío del Excel del set de pruebas completado. ⏳ Pendiente del autor.

## Decisiones históricas de la publicación (ya ejecutadas — no repetir)

Registro de lo realizado en la publicación inicial; se conserva como contexto, **no como instrucciones pendientes**:

- **Repositorio público**: `dmaia-fullstack-technical-assessment` en GitHub (creado con `gh repo create`; primer push de `main` realizado).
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

## Despliegue de la aplicación (plan — USD $0/mes)

Arquitectura objetivo: **Netlify Free** (frontend estático, preferido) + **Render Free** (API Node) + **Neon Free** (PostgreSQL). Sin tarjetas, sin facturación automática ni upgrades; se aceptan cold starts y cuotas de los planes gratuitos. Render y Neon son proveedores definitivos. Vercel Hobby queda como alternativa condicionada (ver "Frontend" abajo).

### Conexión frontend ↔ API (mismo origen)

El cliente HTTP (`apps/web/src/lib/api/client.ts`) llama siempre a rutas relativas `/api/v1/...`; no usa `VITE_API_BASE_URL`. Por tanto el frontend se sirve como estático y `/api/*` se reescribe hacia Render, de modo que la llamada es **same-origin**: no hace falta CORS ni exponer la URL de la API en el bundle.

- **En Netlify**: el archivo `apps/web/public/_redirects` se copia a `dist/` en el build. Debe contener una línea de proxy reverso (status `200`):
  ```
  /api/*  https://<api>.onrender.com/api/:splat  200
  ```
  Netlify reenvía la petición (con query string) a Render y sirve la respuesta como si fuera propia. Se crea al desplegar, con la URL real del Web Service de Render.
- **En Vercel** (solo si se justificara Hobby): `apps/web/vercel.json` ya contiene el rewrite equivalente `/api/:path*` con un placeholder documentado que se sustituye por la URL real.

### Base de datos — Neon (rama `demo`)

1. Crear proyecto Neon (plan Free — según neon.com/pricing: «no credit card required», sin límite de tiempo) y una **branch `demo`** para los datos de demostración. Para las pruebas E2E de los casos obligatorios se creará una **branch Neon independiente** (p. ej. `e2e`) — nunca se mezclarán datos.
2. En Neon dashboard → Connect, copiar dos cadenas del mismo branch:
   - **Pooled** (host con sufijo `-pooler`): es la `DATABASE_URL` de runtime de la API en Render (el pooler de Neon es compatible con el pool de conexiones de Prisma).
   - **Directa** (host sin `-pooler`): se usa **solo** para migraciones y seed, pasándola como `DATABASE_URL` del comando (el `schema.prisma` no tiene `directUrl`: hacerlo obligatorio rompería `prisma generate`/`validate` en CI y en cualquier `.env` local sin la variable — verificado con Prisma 6.19.3).
3. La cuota Free de Neon (1 GB storage, ~100 CU-h/mes por proyecto, scale-to-zero tras ~5 min) es suficiente para la demo; superarla solo suspende el compute hasta el siguiente ciclo — nunca genera cargo.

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
- Según la documentación oficial de Render (render.com/docs/free y render.com/docs/your-first-deploy): el plan Free no requiere tarjeta y este tutorial de despliegue indica explícitamente «No payment is required». No contratar plan de pago ni añadir método de pago en el workspace.

### Frontend — Netlify Free (preferido)

Se elige Netlify Free como proveedor del frontend por defecto por dos motivos verificados en sus fuentes oficiales (netlify.com/blog/introducing-netlify-free-plan y netlify.com/pricing, consultadas al escribir este documento):

1. **Sin restricción de uso comercial**: el plan Free permite «deploy commercial projects» explícitamente — a diferencia de Vercel Hobby (ver abajo).
2. **Garantía de coste cero verificable**: el plan Free funciona por créditos con un límite duro mensual (300 créditos/mes) que **no puede superarse ni generar cargos**; no admite auto-recarga ni overage. Netlify declara «no credit card required and no fees. Ever».

Configuración en Netlify (sitio estático conectado al repo GitHub):

- **Build settings** (en *Site configuration → Build & deploy*, o `netlify.toml` en la raíz del repo):
  - Base directory: *(vacío = raíz del monorepo)*
  - Build command: `npm ci && npm run build -w @dmaia/shared && npm run build -w @dmaia/web`
  - Publish directory: `apps/web/dist`
  - Node version: 24 (Netlify la detecta de `.nvmrc`/`NODE_VERSION` o se fija en variables de entorno; los workspaces npm exigen `npm ci` desde la raíz, por eso no se usa *base directory*).
- **Proxy `/api/*`**: crear `apps/web/public/_redirects` (Netlify lo copia a `dist/` durante el build de Vite) con la línea documentada en «Conexión frontend ↔ API». Alternativa equivalente: `netlify.toml` con `[[redirects]] from = "/api/*" to = "https://<api>.onrender.com/api/:splat" status = 200 force = true`.
- Sin variables de entorno obligatorias en el frontend.
- Límite práctico: 300 créditos/mes y suspensión del sitio al agotarlos (se reactiva al mes siguiente o subiendo de plan — **no se subirá**). Para esta demo el consumo está muy por debajo.

### Frontend — Vercel Hobby (alternativa condicionada, NO preferida)

Los términos de Vercel (vercel.com/legal/terms, sección «Hobby Plan») exigen que el plan Hobby se use «for your personal or non-commercial use» sin definir qué cuenta como comercial ni cubrir explícitamente una prueba técnica profesional. **No puede justificarse con claridad que este uso cumpla la condición**, por lo que Vercel Hobby no es la opción por defecto. Solo se usaría si se confirma por escrito con Vercel Support que el caso concreto está permitido.

Si se usara Vercel (documentado por si acaso):

- Proyecto conectado al repo; **Root Directory**: `apps/web`; Framework: Vite.
- **Install Command**: `cd ../.. && npm ci` · **Build Command**: `cd ../.. && npm run build -w @dmaia/shared && npm run build -w @dmaia/web` · **Output Directory**: `dist`.
- Rewrite `/api/:path*` → `https://<api>.onrender.com/api/:path*` ya preparado en `apps/web/vercel.json` (placeholder a sustituir por la URL real).
- Límite Free: si el uso se considerara comercial, Vercel puede desactivar el despliegue sin previo aviso → riesgo de disponibilidad de la entrega.

### Comandos desde la raíz del monorepo (verificación)

| Propósito | Comando |
|---|---|
| Build completo (shared → api → web) | `npm run build` |
| Build solo web | `npm run build:web` (requiere `npm run build:shared` previo) |
| Build solo api | `npm run build:api` (idem) |
| Arranque api (tras build) | `npm run start -w @dmaia/api` → `node apps/api/dist/index.js` |
| Prisma generate | `npm run prisma:generate` (= `prisma generate` en `apps/api`) |

### Limitaciones de los planes gratuitos (verificar vigencia al desplegar)

- **Render Free**: el servicio se suspende tras ~15 min sin tráfico → cold start de ~30-60 s en el primer request; ~750 h/mes de instancia; RAM 512 MB; un web service free por cuenta. Sin tarjeta (verificado en docs oficiales).
- **Neon Free**: compute con scale-to-zero (cold start de BD ~1 s), 1 GB storage por proyecto, ~100 CU-h/mes por proyecto, hasta 10 branches por proyecto. Sin tarjeta (verificado en neon.com/pricing). Superar la cuota suspende el compute hasta el siguiente ciclo — sin cargos.
- **Netlify Free**: 300 créditos/mes con límite duro (sin overage ni cargo posible), ~100 GB bandwidth y 300 min de build según el anuncio oficial; al agotarse el sitio se suspende hasta el siguiente ciclo. Sin tarjeta (verificado: «no credit card required and no fees. Ever»).
- **Vercel Hobby** (solo si se justificara): uso «personal o no comercial» sin definición clara; al superar límites el servicio se pausa ~30 días; Vercel puede eliminar despliegues Hobby a su discreción.
- Coste total estimado: **USD $0/mes** en los tres servicios elegidos (Netlify + Render + Neon).

## Comandos de publicación inicial — REGISTRO HISTÓRICO (ya ejecutados, NO repetir)

Todo lo de esta sección se completó durante la publicación inicial del repositorio. **No volver a ejecutar** `gh repo create`, el primer push ni los pasos de PR: el repo público existe, `main` está protegido y todos los PRs de funcionalidades están fusionados — el PR #16 (esta preparación de despliegue) sigue abierto y pendiente de revisión. Se conserva solo como constancia de lo realizado.

```powershell
# 1. [EJECUTADO] Crear el repositorio público y empujar main
gh repo create dmaia-fullstack-technical-assessment --public `
  --description "Prueba técnica DMAIA AI Solutions — facturación asistida por IA" `
  --source=. --remote=origin --push

# 2. [EJECUTADO] Ramas de trabajo con cambios de las Etapas 2–3
git switch -c feature/etapa-2-3-diseno-y-persistencia
git push -u origin feature/etapa-2-3-diseno-y-persistencia

# 3. [EJECUTADO] Pull Requests y fusiones de funcionalidades (merge commits; el PR #16 sigue abierto)
gh pr create --base main --title "..." --body "..."
gh pr merge --merge --delete-branch

# 4. [EJECUTADO] Protección de main (PR obligatorio + checks obligatorios + sin force-push)
```

**Pasos realmente pendientes** (cuando se autorice el despliegue): crear el proyecto Neon + branch `demo` y `e2e`, ejecutar `prisma migrate deploy` + `prisma:seed` contra la conexión directa, crear el Web Service en Render con las variables indicadas, crear el sitio en Netlify con el build/publish y el `_redirects`, y verificar `https://<sitio>.netlify.app/api/health` a través del proxy. Ver secciones anteriores para los comandos exactos.

## Checklist de publicación (estado real)

- [x] Historial sin documentos originales ni datos sensibles (verificado).
- [x] Autoría *noreply* en el commit inicial y en la config local.
- [x] `.env` y artefactos (`node_modules`, `dist`, `.cache`) ignorados.
- [x] CI definido (`verify` + `integration`) y en verde en `main`.
- [x] Repositorio público creado, `main` protegido y todos los PRs de funcionalidades fusionados (B7.3 completa: PRs #13, #14, #15 y #17). El PR #16 de preparación del despliegue permanece abierto.
- [x] Aplicar la migración en una PostgreSQL local real y correr `test:integration` en local (Etapa 4 · B0/B2: 24 casos en verde).
- [ ] Despliegue gratuito (Netlify + Render + Neon, USD $0) + video + envío del Excel (etapa de entrega).
