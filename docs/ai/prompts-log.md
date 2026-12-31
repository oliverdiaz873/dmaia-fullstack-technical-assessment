# Registro de mandatos al asistente de IA

> Resumen de las instrucciones relevantes enviadas a OpenCode durante el desarrollo. Se actualizará en cada etapa.

## 2026-12-31 — Auditoría de solo lectura (previa)

- Inspeccionar el proyecto y los documentos de `docs/` sin crear, editar, eliminar ni instalar nada.
- Entregar informe breve: estado, documentos, tecnologías, riesgos y recomendaciones. Esperar aprobación.

Resultado: se localizaron los dos documentos originales (PDF de la prueba y Excel del set de pruebas) en `C:\Users\dell\Desktop\dmaia-fullstack-technical-assessment\docs\`, sin código previo.

## 2026-12-31 — Etapa 1: Inicialización del proyecto

- Trabajar exclusivamente en `dmaia-fullstack-technical-assessment`; documentos originales intactos.
- Stack: React + TypeScript + Vite + Tailwind CSS; Node + Express + TypeScript + Zod; PostgreSQL + Prisma; Vitest + Playwright; npm workspaces.
- Arquitectura monorepo con feature-based architecture en frontend y backend; contratos compartidos en `packages/shared`.
- Preparar estructura documental, configuraciones, scripts y verificación.
- **Sin** funcionalidades de negocio, sin SQLite, sin Docker como requisito, sin repositorio remoto ni publicación, sin claves.
- No mover ni duplicar los documentos originales; conservar sus nombres reales.
- Informe final y espera de aprobación antes del diseño de BD y el desarrollo funcional.

## Pendiente

- Registrar aquí los mandatos de las etapas siguientes (diseño de BD, desarrollo funcional, pruebas del set, despliegue y video).
