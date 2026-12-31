# Uso de herramientas de IA

> **Estado: Etapas 1–3 y publicación en GitHub completadas.** El enunciado permite programar con herramientas de IA (Claude Code, GPT u otra) y evalúa cómo se las dirige y se comprueba su trabajo.

## Herramienta utilizada

- **OpenCode** (asistente de desarrollo en este entorno), modelo Muse Ember 1.1 Free.

## Metodología de trabajo

1. **Auditoría previa de solo lectura**: antes de tocar nada se inspeccionó el proyecto, los documentos originales (PDF y Excel) y el entorno disponible, y se presentó un informe.
2. **Trabajo por etapas con aprobación humana**: cada etapa se autoriza explícitamente (p. ej., esta inicialización prohíbe implementar funcionalidades de negocio) y no se avanza a la siguiente sin aprobación.
3. **Supervisión y verificación humana**: los comandos generados se ejecutan y se comprueban sus resultados reales (compilaciones, tipos, pruebas, hashes de los originales). Los errores se corrigen y se reportan, no se ocultan.
4. **Sin integraciones de IA en el producto todavía**: hasta la Etapa 4 no se ha integrado ningún proveedor de IA a la aplicación; la decisión (API real vs. parser simulado) queda registrada como pendiente en `docs/architecture/architecture-decisions.md`.

## Verificación de resultados

- Instalación de dependencias y compilaciones ejecutadas de verdad tras cada cambio relevante.
- Pruebas mínimas reales (Vitest + supertest + Playwright), no aserciones ficticias.
- Integridad de los documentos originales comprobada con SHA-256 antes/después.
- Git/GitHub: repositorio **público** creado por el autor (`oliverdiaz873/dmaia-fullstack-technical-assessment`), `main` protegida (PR obligatorio + checks de CI) y trabajo por ramas `feature/*` con PRs verificados en CI antes de fusionar; secretos solo en `.env` local (ignorado, nunca versionado).

## Registro

Los mandatos relevantes enviados al asistente se resumen en `docs/ai/prompts-log.md`. Las instrucciones principales para la entrega final formarán parte del README público.
