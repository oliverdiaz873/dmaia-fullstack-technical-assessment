import { Button } from "../../components/ui/Button";
import { Field, controlClassName } from "../../components/ui/Field";
import { formatCents, parsePriceToCents, previewTotals } from "../../lib/money";
import type { TaxMode } from "../../lib/api/types";
import { parseFormLines, type InvoiceLineForm, type LineFormErrors } from "./invoice-form";

const GRID_DESKTOP =
  "lg:grid-cols-[minmax(150px,2fr)_74px_132px_92px_minmax(96px,1fr)_44px] lg:items-end";

interface InvoiceLinesEditorProps {
  lines: InvoiceLineForm[];
  taxMode: TaxMode;
  disabled: boolean;
  lineErrors?: LineFormErrors[];
  onChange: (lines: InvoiceLineForm[]) => void;
  onAdd: () => void;
}

/**
 * Editor de líneas del borrador (patrón visual B7.1): rejilla en escritorio
 * y tarjetas apiladas en móvil. Es presentacional y controlado: no conoce
 * la API; el total por línea es vista previa calculada con el motor compartido.
 */
export function InvoiceLinesEditor({
  lines,
  taxMode,
  disabled,
  lineErrors = [],
  onChange,
  onAdd,
}: InvoiceLinesEditorProps) {
  const updateLine = (index: number, patch: Partial<InvoiceLineForm>) => {
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const removeLine = (index: number) => {
    onChange(lines.filter((_, i) => i !== index));
  };

  const parsed = parseFormLines({ customerName: "", taxMode, lines });

  return (
    <div>
      <div
        aria-hidden="true"
        className={`mt-1 hidden pb-2 text-[11.5px] font-extrabold tracking-[0.07em] text-ink-3 uppercase lg:grid ${GRID_DESKTOP}`}
      >
        <span>Descripción</span>
        <span>Cant.</span>
        <span>Precio RD$</span>
        <span>Desc. %</span>
        <span className="text-right">Total línea</span>
        <span />
      </div>

      {lines.length === 0 && (
        <p className="py-3 text-sm text-ink-2">Sin líneas. Agrega una línea para continuar.</p>
      )}

      {lines.map((line, index) => {
        const errors = lineErrors[index] ?? {};
        const price = parsePriceToCents(line.priceText);
        const lineTotal = parsed?.[index]
          ? previewTotals([parsed[index]!], taxMode)?.lines[0]?.lineTotalCents
          : undefined;
        const idBase = `line-${line.key}`;
        return (
          <div
            key={line.key}
            className={`mt-3 grid grid-cols-2 gap-2.5 rounded-xl border border-line bg-[#fcfdfe] p-3.5 ${GRID_DESKTOP} lg:mt-0 lg:rounded-none lg:border-x-0 lg:border-t lg:border-line lg:bg-transparent lg:px-0 lg:py-3.5`}
          >
            <div className="col-span-2 lg:col-span-1">
              <Field
                label="Descripción"
                htmlFor={`${idBase}-description`}
                errorId={`${idBase}-description-error`}
                error={errors.description}
                className="mb-0"
              >
                <input
                  id={`${idBase}-description`}
                  data-testid={`line-description-${index}`}
                  type="text"
                  value={line.description}
                  disabled={disabled}
                  maxLength={200}
                  aria-invalid={errors.description ? true : undefined}
                  aria-describedby={errors.description ? `${idBase}-description-error` : undefined}
                  className={controlClassName}
                  onChange={(e) => updateLine(index, { description: e.target.value })}
                />
              </Field>
            </div>

            <Field
              label="Cant."
              htmlFor={`${idBase}-quantity`}
              errorId={`${idBase}-quantity-error`}
              error={errors.quantity}
              className="mb-0"
            >
              <input
                id={`${idBase}-quantity`}
                data-testid={`line-quantity-${index}`}
                type="text"
                inputMode="numeric"
                value={line.quantityText}
                disabled={disabled}
                aria-invalid={errors.quantity ? true : undefined}
                aria-describedby={errors.quantity ? `${idBase}-quantity-error` : undefined}
                className={controlClassName}
                onChange={(e) => updateLine(index, { quantityText: e.target.value })}
              />
            </Field>

            <Field
              label="Precio RD$"
              htmlFor={`${idBase}-price`}
              errorId={`${idBase}-price-error`}
              error={errors.price}
              hint={
                price.status === "ok" && price.warnings.includes("AMBIGUOUS_AMOUNT")
                  ? "Formato ambiguo (punto + 3 dígitos): se interpretó como miles. Revísalo."
                  : undefined
              }
              className="mb-0"
            >
              <input
                id={`${idBase}-price`}
                data-testid={`line-price-${index}`}
                type="text"
                inputMode="decimal"
                value={line.priceText}
                disabled={disabled}
                aria-invalid={errors.price ? true : undefined}
                aria-describedby={errors.price ? `${idBase}-price-error` : undefined}
                className={controlClassName}
                onChange={(e) => updateLine(index, { priceText: e.target.value })}
              />
            </Field>

            <Field
              label="Desc. %"
              htmlFor={`${idBase}-discount`}
              errorId={`${idBase}-discount-error`}
              error={errors.discount}
              className="mb-0"
            >
              <input
                id={`${idBase}-discount`}
                data-testid={`line-discount-${index}`}
                type="text"
                inputMode="decimal"
                value={line.discountPercentText}
                disabled={disabled}
                aria-invalid={errors.discount ? true : undefined}
                aria-describedby={errors.discount ? `${idBase}-discount-error` : undefined}
                className={controlClassName}
                onChange={(e) => updateLine(index, { discountPercentText: e.target.value })}
              />
            </Field>

            <div className="col-span-2 lg:col-span-1">
              <span className="mb-1 block text-[11.5px] font-extrabold tracking-[0.07em] text-ink-3 uppercase lg:hidden">
                Total línea
              </span>
              <span
                data-testid={`line-total-${index}`}
                className="flex min-h-11 items-center justify-end rounded-[10px] bg-brand-50 px-3 font-extrabold whitespace-nowrap text-brand-950 tabular-nums lg:bg-transparent lg:px-0"
              >
                {lineTotal !== undefined ? formatCents(lineTotal) : "—"}
              </span>
            </div>

            <div className="col-span-2 flex justify-end lg:col-span-1">
              <button
                type="button"
                data-testid={`btn-delete-line-${index}`}
                disabled={disabled}
                aria-label={`Eliminar línea ${index + 1}`}
                onClick={() => removeLine(index)}
                className="grid h-11 w-11 place-items-center rounded-[10px] border border-line-2 bg-white text-lg text-err hover:bg-err-bg disabled:cursor-not-allowed disabled:opacity-40"
              >
                ×
              </button>
            </div>
          </div>
        );
      })}

      <Button
        variant="soft"
        data-testid="btn-add-line"
        disabled={disabled || lines.length >= 100}
        onClick={onAdd}
        className="mt-4"
      >
        + Agregar línea
      </Button>
      {lines.length >= 100 && (
        <p className="mt-2 text-xs text-ink-3">Máximo de 100 líneas alcanzado.</p>
      )}
    </div>
  );
}
