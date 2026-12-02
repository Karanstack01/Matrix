import { z } from "zod";

export const SupplierQuoteSchema = z.object({
  supplierName: z.string().min(1),
  supplierLocation: z.string().optional(),
  materialSpec: z.string().min(1),
  grade: z.string().optional(),
  quantity: z.number().positive(),
  unit: z.string().min(1),
  currency: z.string().default("USD"),
  unitPrice: z.number().nonnegative(),
  nonRecoverableTaxAndDuties: z.number().nonnegative().default(0),
  freightCost: z.number().nonnegative().default(0),
  insuranceCost: z.number().nonnegative().default(0),
  handlingCost: z.number().nonnegative().default(0),
  packagingCost: z.number().nonnegative().default(0),
  otherAttributableCosts: z.number().nonnegative().default(0),
  expectedRejectionRatePercent: z.number().min(0).max(99).default(0),
  reworkCostPerRejectedUnit: z.number().nonnegative().default(0),
  paymentTermsDays: z.number().int().min(0).default(0),
  annualCostOfCapitalPercent: z.number().min(0).max(100).default(12),
  leadTimeDays: z.number().int().nonnegative().optional(),
  moq: z.number().positive().optional(),
  certifications: z.array(z.string()).default([]),
  quoteDate: z.string().optional(),
  quoteValidUntil: z.string().optional(),
  isIndicativeBenchmark: z.boolean().default(false),
});

export type SupplierQuoteInput = z.infer<typeof SupplierQuoteSchema>;

export interface NormalizedSupplierEvaluation {
  supplierName: string;
  materialSpec: string;
  quantity: number;
  unit: string;
  currency: string;
  materialCost: number;
  freightAndInsurance: number;
  nonRecoverableTaxAndDuties: number;
  handlingAndPackaging: number;
  otherAttributableCosts: number;
  totalLandedCost: number;
  expectedRejectedUnits: number;
  acceptedUnits: number;
  reworkCost: number;
  financingCreditBenefit: number;
  netAdjustedProcurementCost: number;
  nominalLandedUnitCost: number;
  effectiveAcceptedUnitCost: number;
  leadTimeDays?: number;
  moqCompliant: boolean;
  missingFieldsChecklist: string[];
  riskFlags: string[];
  isIndicativeBenchmark: boolean;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function evaluateProcurementQuotes(
  quotes: SupplierQuoteInput[],
): {
  comparisons: NormalizedSupplierEvaluation[];
  recommendedSupplier: string | null;
  savingsVsHighestEffectiveUnitCost: number | null;
  negotiationLevers: string[];
} {
  const evaluations: NormalizedSupplierEvaluation[] = quotes.map((raw) => {
    const q = SupplierQuoteSchema.parse(raw);

    const materialCost = round2(q.unitPrice * q.quantity);
    const freightAndInsurance = round2(q.freightCost + q.insuranceCost);
    const handlingAndPackaging = round2(q.handlingCost + q.packagingCost);
    const totalLandedCost = round2(
      materialCost +
        freightAndInsurance +
        q.nonRecoverableTaxAndDuties +
        handlingAndPackaging +
        q.otherAttributableCosts,
    );

    const expectedRejectedUnits = round2(
      q.quantity * (q.expectedRejectionRatePercent / 100),
    );
    const acceptedUnits = Math.max(
      0.0001,
      round2(q.quantity - expectedRejectedUnits),
    );
    const reworkCost = round2(
      expectedRejectedUnits * q.reworkCostPerRejectedUnit,
    );

    // Working-capital financing benefit of supplier credit days
    const financingCreditBenefit = round2(
      totalLandedCost *
        (q.annualCostOfCapitalPercent / 100) *
        (q.paymentTermsDays / 365),
    );

    const netAdjustedProcurementCost = round2(
      totalLandedCost + reworkCost - financingCreditBenefit,
    );

    const nominalLandedUnitCost = round2(totalLandedCost / q.quantity);
    const effectiveAcceptedUnitCost = round2(
      netAdjustedProcurementCost / acceptedUnits,
    );

    const missingFieldsChecklist: string[] = [];
    if (!q.grade) missingFieldsChecklist.push("Material grade/standard");
    if (!q.supplierLocation) missingFieldsChecklist.push("Supplier origin location");
    if (q.leadTimeDays === undefined) missingFieldsChecklist.push("Confirmed lead time (days)");
    if (!q.quoteDate) missingFieldsChecklist.push("Quotation issue date");
    if (!q.quoteValidUntil) missingFieldsChecklist.push("Quotation validity expiry");
    if (q.certifications.length === 0) missingFieldsChecklist.push("Quality certifications (COA/ISO)");

    const riskFlags: string[] = [];
    if (q.isIndicativeBenchmark) {
      riskFlags.push("INDICATIVE BENCHMARK ONLY — not a formal binding supplier quotation.");
    }
    if (q.expectedRejectionRatePercent >= 3) {
      riskFlags.push(
        `Elevated rejection risk (${q.expectedRejectionRatePercent}%) increases effective unit cost.`,
      );
    }
    const moqCompliant = q.moq === undefined || q.quantity >= q.moq;
    if (!moqCompliant) {
      riskFlags.push(`Order qty (${q.quantity}) is below MOQ (${q.moq}).`);
    }

    return {
      supplierName: q.supplierName,
      materialSpec: q.materialSpec,
      quantity: q.quantity,
      unit: q.unit,
      currency: q.currency,
      materialCost,
      freightAndInsurance,
      nonRecoverableTaxAndDuties: q.nonRecoverableTaxAndDuties,
      handlingAndPackaging,
      otherAttributableCosts: q.otherAttributableCosts,
      totalLandedCost,
      expectedRejectedUnits,
      acceptedUnits,
      reworkCost,
      financingCreditBenefit,
      netAdjustedProcurementCost,
      nominalLandedUnitCost,
      effectiveAcceptedUnitCost,
      leadTimeDays: q.leadTimeDays,
      moqCompliant,
      missingFieldsChecklist,
      riskFlags,
      isIndicativeBenchmark: q.isIndicativeBenchmark,
    };
  });

  const sorted = [...evaluations].sort(
    (a, b) => a.effectiveAcceptedUnitCost - b.effectiveAcceptedUnitCost,
  );
  const best = sorted[0] ?? null;
  const highest = sorted[sorted.length - 1] ?? null;

  const savingsVsHighestEffectiveUnitCost =
    best && highest && sorted.length > 1
      ? round2(highest.effectiveAcceptedUnitCost - best.effectiveAcceptedUnitCost)
      : null;

  const negotiationLevers: string[] = [
    "Benchmark landed cost (freight + duties + packaging) separately from ex-works unit price.",
    "Tie payment release or penalty clauses to incoming QC acceptance thresholds.",
    "Compare early-payment cash discount vs. extended Net credit financing cost.",
  ];
  if (evaluations.some((e) => e.missingFieldsChecklist.length > 0)) {
    negotiationLevers.push(
      "Require written confirmation for missing quotation validity, grade specs, and freight Incoterms before awarding PO.",
    );
  }

  return {
    comparisons: evaluations,
    recommendedSupplier: best?.supplierName ?? null,
    savingsVsHighestEffectiveUnitCost,
    negotiationLevers,
  };
}
