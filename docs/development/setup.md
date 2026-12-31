# Instalación y configuración local

> **Estado: Etapa 1.** Comandos verificados en Windows (PowerShell) con Node 24.
> La aplicación todavía no incluye funcionalidades de negocio: solo arranca la página inicial (esqueleto) y la API con `GET /api/health`.

## Requisitos

- Node.js ≥ 20.19 (probado con v24.x) y npm ≥ 10.
- Git.
- PostgreSQL accesible **solo cuando se implemente la base de datos** (etapa posterior). Prisma puede generar el cliente sin conexión; las migraciones requieren una BD real.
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
npm run test           # Vitest (shared + api + web)
npm run test:e2e       # Playwright (requiere navegador; ver testing.md)
```

## Notas por etapa

- No hay modelos de Prisma ni migraciones todavía: `npm run prisma:migrate` existe como script pero **no debe ejecutarse** hasta aprobar el diseño de BD y tener una conexión válida.
- No commitees `.env`: ya está ignorado por Git; solo se versiona `.env.example`.
