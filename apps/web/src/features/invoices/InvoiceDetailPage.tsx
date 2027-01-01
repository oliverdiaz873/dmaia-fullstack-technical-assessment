import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { Alert } from "../../components/ui/Alert";
import { Button, buttonClassName } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field, controlClassName } from "../../components/ui/Field";
import { StatusPill } from "../../components/ui/StatusPill";
import { useToast } from "../../components/ui/Toast";
import { usePendingAction } from "../../hooks/use-pending-action";
import { ApiError, describeApiError, getValidationIssues } from "../../lib/api/errors";
import type { Attempt, InvoiceDetail, OrderDetail, PossibleDuplicate } from "../../lib/api/types";
import { formatCents, formatInvoiceNumber, previewTotals } from "../../lib/money";
import { getOrder } from "../orders/api";
import { AttemptList, formatDateTime } from "./AttemptList";
import { getInvoiceDetail, patchInvoice } from "./api";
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
  const newLineCounter = useRef(0);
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
        <h1 className="text-[clamp(24px,3vw,32px)] font-extrabold tracking-tight text-brand-950">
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
                disabled={!editable || pending}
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
                      disabled={!editable || pending}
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
              disabled={!editable || pending}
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
                  disabled={!dirty || pending}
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
          </Card>
        </div>
      </div>
    </div>
  );
}
