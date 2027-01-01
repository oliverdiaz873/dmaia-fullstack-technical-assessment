import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { Alert } from "../../components/ui/Alert";
import { Button, buttonClassName } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field, controlClassName } from "../../components/ui/Field";
import { StatusPill } from "../../components/ui/StatusPill";
import { useToast } from "../../components/ui/Toast";
import { usePendingAction } from "../../hooks/use-pending-action";
import {
  ApiError,
  describeApiError,
  getConfirmationCode,
  getDuplicateCandidates,
  getValidationIssues,
} from "../../lib/api/errors";
import { newIdempotencyKey } from "../../lib/api/idempotency";
import { RetainedKeyStore, requestFingerprint } from "../../lib/api/retained-request";
import type {
  Attempt,
  DuplicateCandidate,
  InvoiceDetail,
  InvoiceDetailResponse,
  OrderDetail,
  PossibleDuplicate,
} from "../../lib/api/types";
import { formatCents, formatInvoiceNumber, previewTotals } from "../../lib/money";
import { getOrder } from "../orders/api";
import { AttemptList, formatDateTime } from "./AttemptList";
import { getInvoiceDetail, patchInvoice, confirmInvoice, submitInvoice } from "./api";
import { ConfirmInvoiceDialog } from "./ConfirmInvoiceDialog";
import { InvoiceLinesEditor } from "./InvoiceLinesEditor";
import {
  formErrorsFromIssues,
  formFromInvoice,
  hasInvoiceFormErrors,
  isInvoiceFormDirty,
  newLineForm,
  parseFormLines,
  toPatchBody,
  validateInvoiceForm,
  type InvoiceFormErrors,
  type InvoiceFormState,
} from "./invoice-form";

const SAVE_ACTION = "patch-invoice";
const CONFIRM_ACTION = "confirm-invoice";
const SUBMIT_ACTION = "submit-invoice";

function StepTitle({ n, children }: { n: number; children: string }) {
  return (
    <h2 className="mb-3.5 flex items-center gap-2.5 text-[17px] font-bold text-brand-950">
      <span
        aria-hidden="true"
        className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-lg bg-brand-900 text-[13px] text-white"
      >
        {n}
      </span>
      {children}
    </h2>
  );
}

const FIELD_ORDER = ["description", "quantity", "price", "discount"] as const;

function fieldIdForError(errors: InvoiceFormErrors, form: InvoiceFormState): string | undefined {
  if (errors.customer) return "f-customer";
  for (const [index, lineErrors] of errors.lineErrors.entries()) {
    for (const field of FIELD_ORDER) {
      if (lineErrors[field]) return `line-${form.lines[index]?.key ?? index}-${field}`;
    }
  }
  return undefined;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/**
 * Detalle y edición de una factura (B7.3 PR 3): lectura de la orden y de
 * los intentos, edición solo en `DRAFT`/`REJECTED`, guardado con
 * `expectedVersion` y totales siempre adoptados de la respuesta del servidor.
 * Confirmación y envío llegan en PR 4.
 */
export function InvoiceDetailPage() {
  const { id } = useParams();
  const { run, isPending } = usePendingAction();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [possibleDuplicates, setPossibleDuplicates] = useState<PossibleDuplicate[]>([]);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [orderLoadFailed, setOrderLoadFailed] = useState(false);
  const [form, setForm] = useState<InvoiceFormState | null>(null);
  const [formErrors, setFormErrors] = useState<InvoiceFormErrors>({ lineErrors: [] });
  const [saveError, setSaveError] = useState<unknown>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Elemento que abrió el diálogo de confirmación: el foco vuelve a él al
  // cerrar (se captura en el clic, antes de que el diálogo robe el foco).
  const [confirmOpener, setConfirmOpener] = useState<HTMLElement | null>(null);
  const [dupCandidates, setDupCandidates] = useState<DuplicateCandidate[] | null>(null);
  const [ackDuplicate, setAckDuplicate] = useState(false);
  const [confirmError, setConfirmError] = useState<unknown>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [confirmRetained] = useState(() => new RetainedKeyStore());
  const [submitRetained] = useState(() => new RetainedKeyStore());
  const newLineCounter = useRef(0);
  // Destino de foco estable cuando el opener del diálogo desaparece (p. ej.
  // «Confirmar factura» se desmonta al pasar de DRAFT a CONFIRMED).
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // Secuencia de cargas: cada `load` (montaje, cambio de `id` o reintento
  // manual) la incrementa; solo la última puede aplicar su resultado. Junto
  // al AbortController esto aísla el estado cuando cambia la factura en URL.
  const loadSeqRef = useRef(0);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!id) return;
      const seq = ++loadSeqRef.current;
      const isCurrent = () => seq === loadSeqRef.current && !signal?.aborted;
      // Aislamiento inmediato: nada de la factura anterior queda visible ni
      // editable mientras carga la nueva (también en reintentos manuales).
      setInvoice(null);
      setForm(null);
      setAttempts([]);
      setPossibleDuplicates([]);
      setOrder(null);
      setOrderLoadFailed(false);
      setFormErrors({ lineErrors: [] });
      setSaveError(null);
      setConfirmOpen(false);
      setConfirmOpener(null);
      setDupCandidates(null);
      setAckDuplicate(false);
      setConfirmError(null);
      setSubmitError(null);
      setLoading(true);
      setLoadError(null);
      try {
        const res = await getInvoiceDetail(id, signal);
        if (!isCurrent()) return;
        setInvoice(res.invoice);
        setAttempts(res.attempts);
        setPossibleDuplicates(res.possibleDuplicateOf);
        setForm(formFromInvoice(res.invoice));
        setFormErrors({ lineErrors: res.invoice.lines.map(() => ({})) });
        setSaveError(null);
        try {
          const orderRes = await getOrder(res.invoice.orderId, signal);
          if (isCurrent()) {
            setOrder(orderRes.order);
            setOrderLoadFailed(false);
          }
        } catch (orderError) {
          if (isCurrent() && !isAbortError(orderError)) {
            setOrder(null);
            setOrderLoadFailed(true);
          }
        }
      } catch (error) {
        if (!isCurrent() || isAbortError(error)) return;
        setLoadError(error);
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const editable =
    invoice !== null && (invoice.status === "DRAFT" || invoice.status === "REJECTED");
  const dirty = useMemo(
    () => invoice !== null && form !== null && isInvoiceFormDirty(invoice, form),
    [invoice, form],
  );
  const pending = invoice ? isPending(`${SAVE_ACTION}:${invoice.id}`) : false;
  const pendingConfirm = invoice ? isPending(`${CONFIRM_ACTION}:${invoice.id}`) : false;
  const pendingSubmit = invoice ? isPending(`${SUBMIT_ACTION}:${invoice.id}`) : false;
  const anyLifecyclePending = pending || pendingConfirm || pendingSubmit;

  const preview = useMemo(() => {
    if (!invoice || !form || !editable) return null;
    const parsed = parseFormLines(form);
    return parsed ? previewTotals(parsed, form.taxMode) : null;
  }, [invoice, form, editable]);

  if (!id) return null;

  if (loading && !invoice) {
    return (
      <div
        className="mx-auto w-full max-w-[1240px] px-4 py-10 sm:px-6 lg:px-10"
        aria-label="Cargando factura"
      >
        <div className="skeleton mb-3 h-9 w-64" />
        <div className="skeleton h-64 w-full" />
      </div>
    );
  }

  if (loadError || !invoice || !form) {
    const info = describeApiError(
      loadError ?? new ApiError(404, "NOT_FOUND", "Factura no encontrada."),
    );
    return (
      <div className="mx-auto w-full max-w-[1240px] px-4 py-10 sm:px-6 lg:px-10">
        <Card className="max-w-[720px]">
          <Alert variant="error" title={info.title}>
            <p>{info.message}</p>
            {info.hint && <p className="mt-1 text-[13px] opacity-90">{info.hint}</p>}
          </Alert>
          <div className="mt-5 flex flex-wrap gap-2.5">
            <Button variant="ghost" data-testid="btn-retry-load" onClick={() => void load()}>
              Reintentar
            </Button>
            <Link to="/invoices" className={buttonClassName("ghost")}>
              Volver a facturas
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  const totals = preview ?? invoice;
  const rejectedTitle =
    "Rechazada por el servicio: " + (invoice.lastRejectionReason ?? "motivo no especificado");
  const confirmedMeta = invoice.confirmedAt
    ? " · confirmada " + formatDateTime(invoice.confirmedAt)
    : "";
  const saveInfo = saveError ? describeApiError(saveError) : null;
  const submitInfo = submitError ? describeApiError(submitError) : null;
  const submitCode = getConfirmationCode(submitError);
  const saveCode = saveError instanceof ApiError ? saveError.code : null;
  const canReloadAfterSaveError = saveCode === "VERSION_CONFLICT" || saveCode === "NETWORK_ERROR";

  const handleSave = () => {
    const errors = validateInvoiceForm(form);
    if (hasInvoiceFormErrors(errors)) {
      setFormErrors(errors);
      const targetId = fieldIdForError(errors, form);
      if (targetId) document.getElementById(targetId)?.focus();
      return;
    }
    setFormErrors({ lineErrors: form.lines.map(() => ({})) });
    setSaveError(null);
    void run(`${SAVE_ACTION}:${invoice.id}`, async () => {
      // Secuencia/factura de partida: si la URL cambió durante el guardado,
      // la respuesta (que pertenece a la factura anterior) no se aplica
      // sobre la pantalla actual.
      const seqAtSave = loadSeqRef.current;
      const isCurrentSave = () => loadSeqRef.current === seqAtSave;
      try {
        const res = await patchInvoice(invoice.id, toPatchBody(invoice.version, form));
        if (!isCurrentSave()) return;
        setInvoice(res.invoice);
        setForm(formFromInvoice(res.invoice));
        setFormErrors({ lineErrors: res.invoice.lines.map(() => ({})) });
        showToast(
          `Borrador guardado · versión ${res.invoice.version} · Total ${formatCents(res.invoice.totalCents)}`,
          "success",
        );
        try {
          const fresh = await getInvoiceDetail(invoice.id);
          if (!isCurrentSave()) return;
          setAttempts(fresh.attempts);
          setPossibleDuplicates(fresh.possibleDuplicateOf);
        } catch {
          // No fatal: el guardado ya quedó adoptado de la respuesta PATCH.
        }
      } catch (error) {
        if (!isCurrentSave()) return;
        if (error instanceof ApiError && error.code === "VALIDATION_ERROR") {
          const mapped = formErrorsFromIssues(getValidationIssues(error), form.lines.length);
          if (hasInvoiceFormErrors(mapped)) {
            setFormErrors(mapped);
            const targetId = fieldIdForError(mapped, form);
            if (targetId) document.getElementById(targetId)?.focus();
            return;
          }
          // Sin ningún error visible tras el mapeo: tratar como error general.
        }
        setSaveError(error);
      }
    });
  };

  /** Adopta una respuesta de detalle completa (factura, intentos, duplicados y formulario). */
  const applyDetailResponse = (res: InvoiceDetailResponse) => {
    setInvoice(res.invoice);
    setAttempts(res.attempts);
    setPossibleDuplicates(res.possibleDuplicateOf);
    setForm(formFromInvoice(res.invoice));
    setFormErrors({ lineErrors: res.invoice.lines.map(() => ({})) });
  };

  /** Re-lee el detalle tras confirmar/enviar; ignora el resultado si la secuencia cambió. */
  const refreshDetail = async (seqAtStart: number): Promise<boolean> => {
    try {
      const fresh = await getInvoiceDetail(invoice.id);
      if (loadSeqRef.current !== seqAtStart) return false;
      applyDetailResponse(fresh);
      return true;
    } catch {
      return false;
    }
  };

  const openConfirm = () => {
    setDupCandidates(null);
    setAckDuplicate(false);
    setConfirmError(null);
    // Capturar el opener ANTES de montar el diálogo (autoFocus le robaría el foco).
    setConfirmOpener(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setConfirmOpen(true);
  };

  const handleConfirm = () => {
    const fingerprint = requestFingerprint(invoice.id, invoice.version, ackDuplicate);
    setConfirmError(null);
    void run(`${CONFIRM_ACTION}:${invoice.id}`, async () => {
      const seqAtStart = loadSeqRef.current;
      const key = confirmRetained.peek(fingerprint) ?? newIdempotencyKey("confirm");
      confirmRetained.retain(key, fingerprint);
      try {
        const res = await confirmInvoice(
          invoice.id,
          { expectedVersion: invoice.version, acknowledgeDuplicate: ackDuplicate || undefined },
          key,
        );
        confirmRetained.clear();
        if (loadSeqRef.current !== seqAtStart) return;
        setInvoice(res.invoice);
        setForm(formFromInvoice(res.invoice));
        setFormErrors({ lineErrors: res.invoice.lines.map(() => ({})) });
        setConfirmOpen(false);
        setDupCandidates(null);
        setAckDuplicate(false);
        showToast(
          `Factura ${formatInvoiceNumber(res.invoice.number)} confirmada. Ya puedes enviarla.`,
          "success",
        );
        await refreshDetail(seqAtStart);
      } catch (error) {
        if (loadSeqRef.current !== seqAtStart) return;
        if (!(error instanceof ApiError && error.code === "NETWORK_ERROR")) {
          confirmRetained.clear();
        }
        if (error instanceof ApiError && error.code === "POSSIBLE_DUPLICATE") {
          setDupCandidates(getDuplicateCandidates(error));
          setAckDuplicate(false);
          setConfirmError(null);
          return;
        }
        if (error instanceof ApiError && error.code === "VERSION_CONFLICT") {
          setConfirmOpen(false);
          setSaveError(error);
          return;
        }
        setConfirmError(error);
      }
    });
  };

  const handleSubmit = () => {
    const fingerprint = requestFingerprint(invoice.id, invoice.version);
    setSubmitError(null);
    void run(`${SUBMIT_ACTION}:${invoice.id}`, async () => {
      const seqAtStart = loadSeqRef.current;
      const key = submitRetained.peek(fingerprint) ?? newIdempotencyKey("submit");
      submitRetained.retain(key, fingerprint);
      try {
        const res = await submitInvoice(invoice.id, { expectedVersion: invoice.version }, key);
        submitRetained.clear();
        if (loadSeqRef.current !== seqAtStart) return;
        const renewed = await refreshDetail(seqAtStart);
        const att = res.attempt;
        if (att.status === "ACCEPTED") {
          showToast(`Aceptada ✓ Código ${att.confirmationCode ?? ""}`, "success");
        } else if (att.status === "REJECTED") {
          showToast(`Rechazada: ${att.rejectionReason ?? "motivo no especificado"}`, "error");
        } else if (att.status === "NO_RESPONSE") {
          showToast("Sin respuesta: envío incierto. Puedes reintentar sin duplicar.", "error");
        }
        if (!renewed && loadSeqRef.current === seqAtStart) {
          setSubmitError(
            new ApiError(
              0,
              "NETWORK_ERROR",
              "El envío se procesó, pero no se pudo recargar la factura. Pulsa «Recargar factura».",
            ),
          );
        }
      } catch (error) {
        if (loadSeqRef.current !== seqAtStart) return;
        if (!(error instanceof ApiError && error.code === "NETWORK_ERROR")) {
          submitRetained.clear();
        }
        setSubmitError(error);
        if (
          error instanceof ApiError &&
          (error.code === "ALREADY_ACCEPTED" ||
            error.code === "SUBMISSION_IN_PROGRESS" ||
            error.code === "STATE_UNCERTAIN")
        ) {
          await refreshDetail(seqAtStart);
        }
      }
    });
  };

  const handleAddLine = () => {
    newLineCounter.current++;
    const key = `new-${Date.now()}-${newLineCounter.current}`;
    setForm({ ...form, lines: [...form.lines, newLineForm(key)] });
  };

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-10">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 pt-6 pb-1">
        <Link to="/invoices" className={buttonClassName("ghost", "min-h-11 px-3.5 py-2")}>
          ← Facturas
        </Link>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-[clamp(24px,3vw,32px)] font-extrabold tracking-tight text-brand-950"
        >
          {invoice.number
            ? `Factura ${formatInvoiceNumber(invoice.number)}`
            : "Borrador sin número"}
        </h1>
        <StatusPill status={invoice.status} />
        <span
          data-testid="editor-version"
          title="Versión para el control de concurrencia (expectedVersion)"
          className="rounded-full border border-line-2 bg-white px-2.5 py-1 text-xs font-bold text-ink-2"
        >
          v{invoice.version}
        </span>
      </div>
      <p className="pb-1.5 text-[13px] text-ink-2">
        {invoice.customerNameSnapshot} · creada {formatDateTime(invoice.createdAt)}
        {confirmedMeta} · RD$ ({invoice.currency})
      </p>

      <div className="mt-2.5 grid gap-4">
        {invoice.status === "REJECTED" && (
          <Alert variant="error" title={rejectedTitle}>
            La factura conserva el número {formatInvoiceNumber(invoice.number)}. Corrige el
            contenido y guárdalo: el reenvío sin cambios será bloqueado por el servidor.
          </Alert>
        )}
        {invoice.status === "CONFIRMED" && (
          <Alert variant="info" title="Confirmada: contenido sellado">
            Factura {formatInvoiceNumber(invoice.number)} lista para enviar. Ya no es editable; si
            el servicio la rechaza, podrás corregirla conservando el número.
          </Alert>
        )}
        {invoice.status === "SUBMISSION_UNCERTAIN" && (
          <Alert variant="warning" title="Envío incierto: la factura está congelada">
            No se obtuvo respuesta utilizable; es posible que el servicio sí la haya procesado. No
            edites el contenido: el reintento seguro se activa en la siguiente etapa.
          </Alert>
        )}
        {invoice.status === "ACCEPTED" && (
          <Alert variant="success" title="Aceptada — factura inmutable">
            Código de confirmación <strong>{invoice.confirmationCode ?? "—"}</strong>. Ningún campo
            puede modificarse.
          </Alert>
        )}
        {invoice.status === "DRAFT" && (
          <Alert variant="info" title="Borrador editable">
            Sin número todavía: el número se asigna una sola vez al confirmar.
          </Alert>
        )}
        {possibleDuplicates.length > 0 && (
          <Alert variant="warning" title="Posible duplicado">
            Ya existe contenido idéntico a la factura{" "}
            {formatInvoiceNumber(possibleDuplicates[0]!.number)} (confirmada en los últimos 30
            días). Al confirmar se te pedirá reconocerlo explícitamente.
          </Alert>
        )}
        {saveInfo && (
          <Alert variant="error" title={saveInfo.title}>
            <p>{saveInfo.message}</p>
            {saveInfo.hint && <p className="mt-1 text-[13px] opacity-90">{saveInfo.hint}</p>}
            {canReloadAfterSaveError && (
              <div className="mt-3">
                <Button variant="soft" data-testid="btn-reload-invoice" onClick={() => void load()}>
                  Recargar factura
                </Button>
              </div>
            )}
          </Alert>
        )}
      </div>

      <div className="grid items-start gap-5 py-4 pb-12 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <div className="grid gap-5">
          <Card>
            <StepTitle n={1}>Cliente y líneas</StepTitle>

            <Field
              label="Cliente"
              htmlFor="f-customer"
              errorId="f-customer-error"
              error={formErrors.customer}
              className="mb-4"
            >
              <input
                id="f-customer"
                data-testid="f-customer"
                type="text"
                value={form.customerName}
                disabled={!editable || anyLifecyclePending}
                maxLength={200}
                autoComplete="organization"
                aria-invalid={formErrors.customer ? true : undefined}
                aria-describedby={formErrors.customer ? "f-customer-error" : undefined}
                className={controlClassName}
                onChange={(e) => setForm({ ...form, customerName: e.target.value })}
              />
            </Field>

            <fieldset className="mb-5 border-0 p-0">
              <legend className="mb-1.5 block text-[13px] font-bold text-brand-950">
                ITBIS (18 %)
              </legend>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Modo de ITBIS">
                {(
                  [
                    { value: "EXCLUDED", label: "Más ITBIS (+18 %)" },
                    { value: "INCLUDED", label: "ITBIS incluido" },
                  ] as const
                ).map((option) => (
                  <label
                    key={option.value}
                    className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-line-2 bg-white px-3.5 py-2.5 font-semibold has-checked:border-brand-600 has-checked:bg-brand-50 ${
                      editable ? "" : "cursor-not-allowed opacity-60"
                    }`}
                  >
                    <input
                      type="radio"
                      name="taxMode"
                      value={option.value}
                      data-testid={`tax-${option.value.toLowerCase()}`}
                      checked={form.taxMode === option.value}
                      disabled={!editable || anyLifecyclePending}
                      className="h-[17px] w-[17px] accent-brand-700"
                      onChange={() => setForm({ ...form, taxMode: option.value })}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-ink-3">
                {form.taxMode === "INCLUDED"
                  ? "Los precios ya incluyen el ITBIS: se desglosa la base dividiendo entre 1,18."
                  : "El precio de línea es antes del impuesto; se suma al total."}
              </p>
            </fieldset>

            <InvoiceLinesEditor
              lines={form.lines}
              taxMode={form.taxMode}
              disabled={!editable || anyLifecyclePending}
              lineErrors={formErrors.lineErrors}
              onChange={(lines) => setForm({ ...form, lines })}
              onAdd={handleAddLine}
            />
            {formErrors.lines && (
              <p role="alert" className="mt-3 text-[13px] font-semibold text-err">
                {formErrors.lines}
              </p>
            )}
          </Card>

          <Card>
            <StepTitle n={2}>Intentos de envío</StepTitle>
            <AttemptList attempts={attempts} />
          </Card>

          <Card>
            <StepTitle n={3}>Pedido original</StepTitle>
            {order ? (
              <>
                <p className="rounded-[10px] border border-line bg-[#f7f9fb] px-3.5 py-3 text-ink-2">
                  {order.rawText}
                </p>
                {order.warnings.length > 0 && (
                  <div className="mt-3 grid gap-2">
                    {order.warnings.map((code) =>
                      code === "AMBIGUOUS_AMOUNT" ? (
                        <Alert key={code} variant="warning" title="Monto ambiguo detectado">
                          Un importe con punto y tres dígitos (como RD$1.500) se interpretó como
                          miles: RD$1,500.00. Revísalo en el borrador antes de confirmar.
                        </Alert>
                      ) : (
                        <p key={code} className="text-[13px] text-warn">
                          ⚠ {code}
                        </p>
                      ),
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-ink-2">
                {orderLoadFailed
                  ? "No se pudo cargar el texto del pedido original. La factura sigue disponible para revisión."
                  : "Cargando el pedido original…"}
              </p>
            )}
          </Card>
        </div>

        <div className="grid gap-5">
          <Card className="lg:sticky lg:top-24" aria-labelledby="summary-title">
            <h2 id="summary-title" className="mb-3.5 text-[17px] font-bold text-brand-950">
              Resumen
            </h2>
            <div className="grid gap-2 text-[15px]">
              <div className="flex justify-between gap-3">
                <span className="text-ink-2">Subtotal</span>
                <b>{formatCents(totals.subtotalCents)}</b>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-ink-2">ITBIS (18&nbsp;%)</span>
                <b>{formatCents(totals.itbisCents)}</b>
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between border-t-2 border-brand-950 pt-3">
              <span className="font-bold">Total</span>
              <b
                data-testid="sum-total"
                className="text-[clamp(22px,2.4vw,28px)] tracking-tight text-brand-950"
              >
                {formatCents(totals.totalCents)}
              </b>
            </div>
            <p className="mt-2 text-xs text-ink-3">
              {editable
                ? "Vista previa mientras editas: los totales definitivos los calcula el servidor al guardar."
                : "Totales registrados por el servidor."}
            </p>
            {editable && (
              <div className="mt-4 grid gap-2.5">
                <Button
                  variant="primary"
                  data-testid="btn-save"
                  loading={pending}
                  disabled={!dirty || anyLifecyclePending}
                  onClick={handleSave}
                  className="w-full"
                >
                  Guardar cambios
                </Button>
                {!dirty && !pending && (
                  <p className="text-center text-xs text-ink-3">Sin cambios por guardar.</p>
                )}
              </div>
            )}

            <div className="mt-4 grid gap-2.5 border-t border-line pt-4">
              {invoice.status === "DRAFT" && (
                <>
                  <Button
                    variant="primary"
                    data-testid="btn-open-confirm"
                    disabled={anyLifecyclePending || dirty}
                    onClick={openConfirm}
                    className="w-full"
                  >
                    Confirmar factura
                  </Button>
                  {dirty && !anyLifecyclePending && (
                    <p className="text-center text-xs text-ink-3">
                      Tienes cambios sin guardar: guarda primero para confirmar.
                    </p>
                  )}
                </>
              )}
              {invoice.status === "CONFIRMED" && (
                <Button
                  variant="primary"
                  data-testid="btn-submit"
                  loading={pendingSubmit}
                  disabled={anyLifecyclePending}
                  onClick={handleSubmit}
                  className="w-full"
                >
                  Enviar al servicio simulado
                </Button>
              )}
              {invoice.status === "SUBMISSION_UNCERTAIN" && (
                <>
                  <Button
                    variant="primary"
                    data-testid="btn-retry-submit"
                    loading={pendingSubmit}
                    disabled={anyLifecyclePending}
                    onClick={handleSubmit}
                    className="w-full"
                  >
                    Reintentar sin duplicar
                  </Button>
                  <p className="text-xs text-ink-3">
                    Se reintenta la misma operación externa, sin editar el contenido ni crear otra
                    factura.
                  </p>
                </>
              )}
              {invoice.status === "REJECTED" && (
                <>
                  <Button
                    variant="primary"
                    data-testid="btn-resubmit"
                    loading={pendingSubmit}
                    disabled={anyLifecyclePending || dirty}
                    onClick={handleSubmit}
                    className="w-full"
                  >
                    Reenviar tras corregir
                  </Button>
                  <p className="text-xs text-ink-3">
                    {dirty
                      ? "Tienes cambios sin guardar: guarda primero para reenviar el contenido corregido."
                      : "Si aún no guardaste una corrección, el servidor puede rechazar el reenvío sin cambios."}
                  </p>
                </>
              )}
              {invoice.status === "ACCEPTED" && invoice.confirmationCode && (
                <p className="text-sm text-ok">
                  <strong>Aceptada</strong> · Código{" "}
                  <code className="rounded bg-[#f0f4f8] px-1.5 py-0.5 font-mono text-xs">
                    {invoice.confirmationCode}
                  </code>
                </p>
              )}
              {submitInfo && (
                <Alert variant="error" title={submitInfo.title}>
                  <p>{submitInfo.message}</p>
                  {submitCode && (
                    <p className="mt-1 text-[13px]">
                      Código de confirmación:{" "}
                      <code className="rounded bg-white/60 px-1.5 py-0.5 font-mono text-xs">
                        {submitCode}
                      </code>
                    </p>
                  )}
                  {submitInfo.hint && (
                    <p className="mt-1 text-[13px] opacity-90">{submitInfo.hint}</p>
                  )}
                </Alert>
              )}
              <Button
                variant="ghost"
                data-testid="btn-reload-detail"
                disabled={anyLifecyclePending}
                onClick={() => void load()}
                className="w-full"
              >
                Recargar factura
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <ConfirmInvoiceDialog
        open={confirmOpen}
        opener={confirmOpener}
        fallbackFocus={headingRef.current}
        invoice={invoice}
        candidates={dupCandidates}
        acknowledge={ackDuplicate}
        onAcknowledgeChange={setAckDuplicate}
        pending={pendingConfirm}
        errorInfo={confirmError ? describeApiError(confirmError) : null}
        onConfirm={handleConfirm}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
