import type { Attempt, AttemptStatus } from "../../lib/api/types";

const ATTEMPT_META: Record<AttemptStatus, { label: string; className: string }> = {
  PENDING: { label: "Pendiente", className: "border-warn-border bg-warn-bg text-warn" },
  ACCEPTED: { label: "Aceptada", className: "border-ok-border bg-ok-bg text-ok" },
  REJECTED: { label: "Rechazada", className: "border-err-border bg-err-bg text-err" },
  NO_RESPONSE: { label: "Sin respuesta", className: "border-warn-border bg-warn-bg text-warn" },
  ABANDONED: { label: "Abandonada", className: "border-draft-border bg-draft-bg text-draft-text" },
};

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("es-DO", { dateStyle: "medium", timeStyle: "short" }).format(
      date,
    );
  } catch {
    return iso;
  }
}

/**
 * Historial de intentos de envío (solo lectura en PR 3; las acciones de
 * envío/reintento llegan en PR 4). Cada intento comparte operación por
 * clave externa: los reintentos de la misma operación se reconocen por ella.
 */
export function AttemptList({ attempts }: { attempts: Attempt[] }) {
  if (attempts.length === 0) {
    return (
      <p className="text-sm text-ink-2">
        Aún no se ha enviado esta factura. Los intentos aparecerán aquí con su clave externa y su
        veredicto.
      </p>
    );
  }

  return (
    <div className="grid gap-2.5">
      {attempts.map((attempt) => {
        const meta = ATTEMPT_META[attempt.status];
        return (
          <article key={attempt.id} className="rounded-xl border border-line bg-white px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">
                <strong>Intento {attempt.attemptNumber}</strong>{" "}
                <code className="rounded bg-[#f0f4f8] px-1.5 py-0.5 font-mono text-xs">
                  {attempt.externalIdempotencyKey}
                </code>
              </span>
              <span
                className={`inline-flex items-center gap-[7px] rounded-full border px-2.5 py-1 text-xs font-bold ${meta.className}`}
              >
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
                {meta.label}
              </span>
            </div>
            {(attempt.responseDetail || attempt.rejectionReason) && (
              <p className="mt-1.5 text-[13px] text-ink-2">
                {attempt.responseDetail ?? attempt.rejectionReason}
              </p>
            )}
            {attempt.confirmationCode && (
              <p className="mt-1 text-[13px] text-ink-2">
                Código de confirmación:{" "}
                <code className="rounded bg-[#f0f4f8] px-1.5 py-0.5 font-mono text-xs">
                  {attempt.confirmationCode}
                </code>
              </p>
            )}
            {attempt.replayedByExternalService && (
              <p className="mt-1 text-[13px] text-ink-2">
                ↺ <strong>Replay del servicio externo</strong>: misma clave, mismo resultado, sin
                reprocesar.
              </p>
            )}
            <p className="mt-1 text-xs text-ink-3">
              Enviado: {formatDateTime(attempt.sentAt)}
              {attempt.respondedAt && ` · Respondido: ${formatDateTime(attempt.respondedAt)}`}
            </p>
          </article>
        );
      })}
    </div>
  );
}
