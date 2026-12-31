-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('DRAFT_CREATED', 'NEEDS_CLARIFICATION', 'BLOCKED_UNSAFE', 'PARSE_FAILED');

-- CreateEnum
CREATE TYPE "ParseSource" AS ENUM ('SIMULATED', 'AI_API');

-- CreateEnum
CREATE TYPE "TaxMode" AS ENUM ('EXCLUDED', 'INCLUDED');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'CONFIRMED', 'SUBMISSION_UNCERTAIN', 'REJECTED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "AttemptStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'NO_RESPONSE', 'ABANDONED');

-- CreateEnum
CREATE TYPE "SimulatedOutcome" AS ENUM ('ACCEPTED', 'REJECTED');

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "rawText" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "status" "OrderStatus" NOT NULL,
    "parseSource" "ParseSource" NOT NULL DEFAULT 'SIMULATED',
    "parsedPayload" JSONB,
    "warnings" JSONB,
    "clarificationNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "customerNameSnapshot" TEXT NOT NULL,
    "number" INTEGER,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "taxMode" "TaxMode" NOT NULL DEFAULT 'EXCLUDED',
    "taxRateBps" INTEGER NOT NULL DEFAULT 1800,
    "currency" TEXT NOT NULL DEFAULT 'DOP',
    "subtotalCents" INTEGER NOT NULL DEFAULT 0,
    "itbisCents" INTEGER NOT NULL DEFAULT 0,
    "totalCents" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "confirmationIdempotencyKey" TEXT,
    "confirmationRequestHash" TEXT,
    "confirmationCode" TEXT,
    "lastRejectionReason" TEXT,
    "signatureHash" TEXT,
    "duplicateAcknowledged" BOOLEAN NOT NULL DEFAULT false,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "discountBps" INTEGER NOT NULL DEFAULT 0,
    "lineTotalCents" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_attempts" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "externalIdempotencyKey" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "clientRequestKey" TEXT,
    "status" "AttemptStatus" NOT NULL DEFAULT 'PENDING',
    "payloadHash" TEXT NOT NULL,
    "confirmationCode" TEXT,
    "rejectionReason" TEXT,
    "responseDetail" TEXT,
    "responsePayload" JSONB,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "external_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulated_external_operations" (
    "externalIdempotencyKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "outcome" "SimulatedOutcome" NOT NULL,
    "confirmationCode" TEXT,
    "rejectionReason" TEXT,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "simulated_external_operations_pkey" PRIMARY KEY ("externalIdempotencyKey")
);

-- CreateTable
CREATE TABLE "invoice_counters" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "nextNumber" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_normalizedName_key" ON "customers"("normalizedName");

-- CreateIndex
CREATE UNIQUE INDEX "orders_idempotencyKey_key" ON "orders"("idempotencyKey");

-- CreateIndex
CREATE INDEX "orders_status_createdAt_idx" ON "orders"("status", "createdAt");

-- CreateIndex
CREATE INDEX "orders_textHash_idx" ON "orders"("textHash");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_orderId_key" ON "invoices"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_confirmationIdempotencyKey_key" ON "invoices"("confirmationIdempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_confirmationCode_key" ON "invoices"("confirmationCode");

-- CreateIndex
CREATE INDEX "invoices_status_createdAt_idx" ON "invoices"("status", "createdAt");

-- CreateIndex
CREATE INDEX "invoices_customerId_createdAt_idx" ON "invoices"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "invoices_signatureHash_idx" ON "invoices"("signatureHash");

-- CreateIndex
CREATE INDEX "invoice_lines_invoiceId_idx" ON "invoice_lines"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_invoiceId_sortOrder_key" ON "invoice_lines"("invoiceId", "sortOrder");

-- CreateIndex
CREATE INDEX "external_attempts_invoiceId_sentAt_idx" ON "external_attempts"("invoiceId", "sentAt");

-- CreateIndex
CREATE INDEX "external_attempts_externalIdempotencyKey_idx" ON "external_attempts"("externalIdempotencyKey");

-- CreateIndex
CREATE INDEX "external_attempts_status_sentAt_idx" ON "external_attempts"("status", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "external_attempts_externalIdempotencyKey_attemptNumber_key" ON "external_attempts"("externalIdempotencyKey", "attemptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "external_attempts_invoiceId_clientRequestKey_key" ON "external_attempts"("invoiceId", "clientRequestKey");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_attempts" ADD CONSTRAINT "external_attempts_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddCheckConstraint (agregados manualmente en Etapa 3.1: Prisma 6.19.3 no
-- soporta restricciones CHECK nativas en el esquema; ver database-design.md)
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subtotal_cents_non_negative" CHECK ("subtotalCents" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_itbis_cents_non_negative" CHECK ("itbisCents" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_total_cents_non_negative" CHECK ("totalCents" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_total_equals_subtotal_plus_itbis" CHECK ("totalCents" = "subtotalCents" + "itbisCents");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_number_positive" CHECK ("number" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_version_at_least_1" CHECK ("version" >= 1);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tax_rate_bps_non_negative" CHECK ("taxRateBps" >= 0);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_unit_price_cents_non_negative" CHECK ("unitPriceCents" >= 0);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_discount_bps_range" CHECK ("discountBps" >= 0 AND "discountBps" <= 10000);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_line_total_cents_non_negative" CHECK ("lineTotalCents" >= 0);
ALTER TABLE "external_attempts" ADD CONSTRAINT "external_attempts_attempt_number_positive" CHECK ("attemptNumber" > 0);
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_next_number_at_least_1" CHECK ("nextNumber" >= 1);

