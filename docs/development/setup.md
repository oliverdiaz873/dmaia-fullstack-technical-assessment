# Instalación y configuración local

> **Estado: Etapas 1–3.** Comandos verificados en Windows (PowerShell) con Node 24.
> La aplicación todavía no incluye funcionalidades de negocio: solo arranca la página inicial (esqueleto) y la API con `GET /api/health`. La persistencia (esquema Prisma, migración inicial, seed y pruebas) está preparada; la migración aún no se ha aplicado en ninguna PostgreSQL local (ver «Notas por etapa»).

## Requisitos

- Node.js ≥ 20.19 (probado con v24.x) y npm ≥ 10.
- Git.
- PostgreSQL accesible para aplicar la migración inicial y correr las pruebas de persistencia (`test:integration`). Prisma puede generar/validar el cliente sin conexión; aplicar migraciones requiere una BD real con una `DATABASE_URL` válida.
- Opcional: GitHub CLI para publicar el repositorio al final.

## Instalación

```powershell
# 1. Instalar dependencias de todos los workspaces
npm install

# 2. Variables de entorno (valores de ejemplo; reemplazar por los reales)
Copy-Item .env.example .env
Copy-Item apps\api\.env.example apps\api\.env
# Edita apps\api\.env y pon tu DATABASE_URL real cuando tengas una BD.

# 3. Generar el cliente de Prisma (no requiere conexión a la BD)
npm run prisma:generate

# 4. (Opcional, con una PostgreSQL disponible) aplicar la migración inicial
#    y sembrar el contador — desde apps/api, con DATABASE_URL válida en .env:
#    npx prisma migrate deploy
#    npm run prisma:seed
```

## Desarrollo

```powershell
npm run dev        # frontend + backend juntos (concurrently)
npm run dev:web    # solo frontend  -> http://localhost:5173
npm run dev:api    # solo backend   -> http://localhost:3001 (GET /api/health)
```

En desarrollo, Vite reenvía `/api/*` a `http://localhost:3001`, por lo que el frontend puede llamar rutas relativas `/api/...`.

## Compilación y verificación

```powershell
npm run build          # shared -> api -> web
npm run typecheck      # TypeScript strict en todo el proyecto
npm run lint           # ESLint
npm run format         # Prettier (escribir)
npm run format:check   # Prettier (solo comprobar)
npm run test           # Vitest completo en local (shared + api + web; persistencia requiere BD)
npm run test:unit      # Vitest unitarias sin BD (shared + web + API)
npm run test:integration # Persistencia (requiere PostgreSQL + migración aplicada; ver testing.md)
npm run test:e2e       # Playwright (requiere navegador; ver testing.md)
```

## Notas por etapa

- El esquema Prisma (7 modelos) y la migración inicial ya existen (Etapa 3), con restricciones CHECK en el SQL. La migración se generó offline y **aún no se ha aplicado** en ninguna PostgreSQL: `npm run prisma:migrate` (`migrate dev`) requiere una conexión válida y no se usa en CI (ahí se usa `migrate deploy`); el seed del contador es idempotente (`npm run prisma:seed`).
- No commitees `.env`: ya está ignorado por Git; solo se versiona `.env.example`.
