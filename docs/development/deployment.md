# Estrategia de publicación y despliegue

> **Estado: Etapa 1 — nada está publicado todavía.** Este documento recoge el plan; el destino concreto se decidirá en la etapa de entrega.

## Requisitos de la entrega (según el enunciado)

- Código en un repositorio **público de GitHub**, sin claves ni datos reales.
- Enlace al programa publicado en un servicio gratuito; si no se logra, explicar por qué.
- README con los pasos para ejecutarla y las instrucciones principales dadas a la IA.
- Video en YouTube «No listado» (5–8 minutos) y envío del Excel del set de pruebas completado.

## Restricciones actuales

- No crear el repositorio remoto ni publicar nada en esta etapa.
- No commitear `.env` ni secretos: solo `.env.example` con valores de ejemplo.
- La base de datos de destino debe ser PostgreSQL (sin SQLite y sin Docker como requisito).

## Plan previsto (pendiente de decisión)

1. **Frontend (`apps/web`)**: sitio estático (`npm run build:web` genera `dist/`), publicable en cualquier hosting estático gratuito.
2. **Backend (`apps/api`)**: proceso Node (`npm run build:api` + `npm run start`), con `PORT` y `DATABASE_URL` por variables de entorno.
3. **Base de datos**: PostgreSQL gestionado gratuito compatible con Prisma; `DATABASE_URL` solo en el entorno de despliegue.
4. **Variables de entorno**: las mismas de `.env.example` (raíz y `apps/api/.env.example`), nunca en el código.
5. **Monorepo**: como son dos aplicaciones independientes, cada despliegue se configura con su propio directorio raíz/comando dentro del mismo repositorio.

## Verificaciones antes de publicar (etapa de entrega)

- `npm run build`, `npm run typecheck`, `npm run lint`, `npm run test` y `npm run test:e2e` en verde.
- `git status` limpio y sin archivos sensibles (`.env`, `node_modules/`, `dist/`, `.cache/` ignorados).
- Documento original del set de pruebas devuelto con solo las celdas amarillas completadas.
