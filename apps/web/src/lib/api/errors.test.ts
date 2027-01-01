import { describe, expect, it } from "vitest";

import {
  ApiError,
  describeApiError,
  getConfirmationCode,
  getDuplicateCandidates,
  getValidationIssues,
} from "./errors";

describe("describeApiError: catálogo de códigos → mensaje para el usuario", () => {
  it.each([
    ["VERSION_CONFLICT", /recargar/i],
    ["POSSIBLE_DUPLICATE", /duplicado/i],
    ["NO_CORRECTION_MADE", /corrig/i],
    ["NOT_CONFIRMED", /confirm/i],
    ["ALREADY_ACCEPTED", /aceptada/i],
    ["STATE_UNCERTAIN", /inciert/i],
    ["SUBMISSION_IN_PROGRESS", /en curso/i],
    ["NOT_FOUND", /no encontr/i],
    ["NETWORK_ERROR", /conexión/i],
  ])("%s produce un mensaje comprensible", (code, pattern) => {
    const info = describeApiError(new ApiError(409, code, "mensaje del servidor"));
    expect(`${info.title} ${info.message} ${info.hint ?? ""}`).toMatch(pattern);
  });

  it("conserva el mensaje del servidor cuando existe", () => {
    const info = describeApiError(
      new ApiError(422, "VALIDATION_ERROR", "La solicitud no superó la validación."),
    );
    expect(info.message).toContain("validación");
  });

  it("errores desconocidos caen en un genérico seguro", () => {
    const info = describeApiError(new Error("boom interno con stack"));
    expect(info.message).not.toContain("boom");
  });
});

describe("extractores de details", () => {
  it("getDuplicateCandidates lee details.candidates del 409", () => {
    const err = new ApiError(409, "POSSIBLE_DUPLICATE", "duplicado", {
      candidates: [
        {
          id: "inv-1",
          number: 1,
          customerNameSnapshot: "Muebles Sol",
          totalCents: 826000,
          confirmedAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    expect(getDuplicateCandidates(err)).toEqual([
      expect.objectContaining({ id: "inv-1", number: 1, customerNameSnapshot: "Muebles Sol" }),
    ]);
  });

  it("getDuplicateCandidates tolera details ausentes o malformados", () => {
    expect(getDuplicateCandidates(new ApiError(409, "X", "x"))).toEqual([]);
    expect(getDuplicateCandidates(new ApiError(409, "X", "x", { candidates: "nope" }))).toEqual([]);
    expect(getDuplicateCandidates(new Error("x"))).toEqual([]);
  });

  it("getValidationIssues lee details.issues sanitizadas", () => {
    const err = new ApiError(422, "VALIDATION_ERROR", "inválido", {
      issues: [{ path: "lines.0.quantity", code: "too_small", message: "Debe ser ≥ 1" }],
    });
    expect(getValidationIssues(err)).toEqual([
      { path: "lines.0.quantity", code: "too_small", message: "Debe ser ≥ 1" },
    ]);
  });

  it("getConfirmationCode lee el código del ALREADY_ACCEPTED", () => {
    const err = new ApiError(409, "ALREADY_ACCEPTED", "aceptada", {
      confirmationCode: "SIM-0001-op1",
    });
    expect(getConfirmationCode(err)).toBe("SIM-0001-op1");
    expect(getConfirmationCode(new ApiError(409, "X", "x"))).toBeNull();
  });
});
