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

## Despliegue de la aplicación (pendiente de decisión)

- Frontend (`apps/web`): sitio estático (`npm run build:web`), publicable en cualquier hosting gratuito.
- Backend (`apps/api`): proceso Node (`npm run build:api` + `npm run start`) con `PORT` y `DATABASE_URL` por variables de entorno de la plataforma.
- Base de datos PostgreSQL gestionada (gratuita) compatible con Prisma; `DATABASE_URL` solo en el entorno, nunca en el repo.
- El destino concreto se decidirá en la etapa de entrega, junto con el video y el envío del Excel.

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
