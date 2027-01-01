import { useRef, useState } from "react";

import { Alert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Field, controlClassName } from "../../components/ui/Field";
import { usePendingAction } from "../../hooks/use-pending-action";
import { ApiError, describeApiError } from "../../lib/api/errors";
import { newIdempotencyKey } from "../../lib/api/idempotency";
import type { CreateOrderResponse } from "../../lib/api/types";
import { createOrder } from "./api";
import { ORDER_EXAMPLES } from "./examples";
import { InterpretationPanel } from "./InterpretationPanel";
import { RAW_TEXT_MAX_LENGTH, toOrderResultView, validateRawText } from "./order-result";

const ACTION_KEY = "create-order";
const HELP_ID = "order-help";
const ERROR_ID = "order-error";
const COUNTER_ID = "order-counter";

interface LastRequest {
  key: string;
  text: string;
  networkFailed: boolean;
}

/**
 * Captura e interpretación de pedidos contra el parser real del backend
 * (`POST /api/v1/orders`). La clave de idempotencia se genera en el handler
 * de envío (nunca en render ni en efectos) y solo se reutiliza cuando el
 * reintento es exactamente la misma solicitud tras un fallo de red.
 */
export function NewOrderPage() {
  const { run, isPending } = usePendingAction();
  const [rawText, setRawText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateOrderResponse | null>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [retryable, setRetryable] = useState(false);
  const lastRequest = useRef<LastRequest | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const pending = isPending(ACTION_KEY);
  const view = result ? toOrderResultView(result) : null;
  const errorInfo = submitError ? describeApiError(submitError) : null;

  const handleTextChange = (value: string) => {
    setRawText(value);
    // M-01: cualquier edición invalida al instante la interpretación anterior,
    // para nunca mostrar un resultado que ya no corresponde al texto visible.
    setResult(null);
    if (fieldError) setFieldError(null);
    // Si el texto ya no es el de la solicitud fallida, deja de ser reintentable tal cual.
    if (retryable && lastRequest.current && value.trim() !== lastRequest.current.text) {
      setRetryable(false);
      setSubmitError(null);
      lastRequest.current = null;
    }
  };

  const handleExample = (text: string) => {
    setRawText(text);
    setFieldError(null);
    setSubmitError(null);
    setRetryable(false);
    setResult(null);
    lastRequest.current = null;
    textareaRef.current?.focus();
  };

  const handleClear = () => {
    setRawText("");
    setFieldError(null);
    setSubmitError(null);
    setRetryable(false);
    setResult(null);
    lastRequest.current = null;
    textareaRef.current?.focus();
  };

  const handleSubmit = (reuseSameKey: boolean) => {
    const validation = validateRawText(rawText);
    if (!validation.ok) {
      setFieldError(validation.message);
      textareaRef.current?.focus();
      return;
    }
    const text = validation.text;
    setFieldError(null);
    setSubmitError(null);
    // M-01: al iniciar una solicitud intencional se descarta el resultado
    // anterior antes de la petición; durante la carga solo se muestra el
    // estado de carga y, si falla, solo el error (nunca el resultado viejo).
    // La clave de idempotencia no se toca aquí: se decide dentro de `run`.
    setResult(null);
    setRetryable(false);

    void run(ACTION_KEY, async () => {
      const previous = lastRequest.current;
      const key =
        reuseSameKey && previous?.networkFailed && previous.text === text
          ? previous.key
          : newIdempotencyKey("order");
      lastRequest.current = { key, text, networkFailed: false };
      try {
        const res = await createOrder(text, key);
        lastRequest.current = null;
        setRetryable(false);
        setResult(res);
      } catch (error) {
        const isNetwork = error instanceof ApiError && error.code === "NETWORK_ERROR";
        lastRequest.current = isNetwork ? { key, text, networkFailed: true } : null;
        setRetryable(isNetwork);
        setSubmitError(error);
      }
    });
  };

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 sm:px-6 lg:px-10">
      <div className="pt-7 pb-1.5">
        <h1 className="text-[clamp(26px,3.4vw,36px)] font-extrabold tracking-tight text-brand-950">
          Nuevo pedido
        </h1>
        <p className="mt-2 max-w-[68ch] text-ink-2">
          Escribe el pedido en lenguaje natural. El sistema lo interpreta y, si está completo, crea
          el borrador de la factura; si falta información, te pedirá una aclaración.
        </p>
      </div>

      <div className="grid items-start gap-5 py-5 pb-12 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <Card>
          <h2 className="mb-3.5 flex items-center gap-2.5 text-[17px] font-bold text-brand-950">
            <span
              aria-hidden="true"
              className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-lg bg-brand-900 text-[13px] text-white"
            >
              1
            </span>
            Tu pedido
          </h2>

          <Field
            label="Pedido en lenguaje natural"
            htmlFor="order-text"
            hintId={HELP_ID}
            errorId={ERROR_ID}
            hint={
              <>
                Incluye el cliente, cada producto con cantidad y precio en RD$, y si el ITBIS va
                incluido o se suma.
                <span id={COUNTER_ID} className="mt-1 block text-right text-xs text-ink-3">
                  {rawText.length} / {RAW_TEXT_MAX_LENGTH}
                </span>
              </>
            }
            error={fieldError ?? undefined}
          >
            <textarea
              ref={textareaRef}
              id="order-text"
              data-testid="order-text"
              rows={4}
              maxLength={RAW_TEXT_MAX_LENGTH}
              value={rawText}
              disabled={pending}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={`${HELP_ID} ${COUNTER_ID}${fieldError ? ` ${ERROR_ID}` : ""}`}
              placeholder="Ej.: Factúrale a Muebles Sol 2 sillas a RD$1,500 cada una, más ITBIS."
              className={`${controlClassName} resize-y leading-relaxed`}
              onChange={(e) => handleTextChange(e.target.value)}
            />
          </Field>

          <div className="mb-4">
            <span id="examples-label" className="mb-1.5 block text-[13px] font-bold text-brand-950">
              Pedidos de ejemplo (procésalos en orden)
            </span>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="examples-label">
              {ORDER_EXAMPLES.map((example) => (
                <button
                  key={example.key}
                  type="button"
                  data-testid={`example-${example.key}`}
                  disabled={pending}
                  onClick={() => handleExample(example.text)}
                  className="min-h-10 rounded-full border border-line-2 bg-white px-3.5 py-2 text-[13px] font-semibold text-ink-2 hover:border-brand-500 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {example.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="primary"
              loading={pending}
              data-testid="btn-interpretar"
              onClick={() => handleSubmit(false)}
            >
              Interpretar pedido <span aria-hidden="true">→</span>
            </Button>
            <Button variant="ghost" disabled={pending} onClick={handleClear}>
              Limpiar
            </Button>
          </div>

          {errorInfo && (
            <Alert variant="error" title={errorInfo.title} className="mt-4">
              <p>{errorInfo.message}</p>
              {errorInfo.hint && <p className="mt-1 text-[13px] opacity-90">{errorInfo.hint}</p>}
              {retryable && (
                <div className="mt-3">
                  <Button
                    variant="soft"
                    data-testid="btn-retry-same"
                    onClick={() => handleSubmit(true)}
                  >
                    Reintentar la misma solicitud
                  </Button>
                </div>
              )}
            </Alert>
          )}

          <p className="mt-3.5 text-xs text-ink-3">
            Al interpretar, el pedido se envía al servidor tal cual lo escribiste; ningún texto se
            interpreta en tu navegador.
          </p>
        </Card>

        <Card aria-live="polite" aria-labelledby="interpretation-title">
          <h2
            id="interpretation-title"
            className="mb-3.5 flex items-center gap-2.5 text-[17px] font-bold text-brand-950"
          >
            <span
              aria-hidden="true"
              className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-lg bg-brand-900 text-[13px] text-white"
            >
              2
            </span>
            Interpretación
          </h2>
          {pending ? (
            <div aria-label="Interpretando el pedido">
              <p className="mb-3 text-sm text-ink-2">Interpretando el pedido…</p>
              <div className="skeleton mb-2.5 h-4" />
              <div className="skeleton mb-2.5 h-4 w-[70%]" />
              <div className="skeleton h-4 w-[85%]" />
            </div>
          ) : (
            <InterpretationPanel view={view} />
          )}
        </Card>
      </div>
    </div>
  );
}
