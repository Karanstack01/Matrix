import { z } from "zod";
import { MatrixError } from "../shared/errors";

export const FinancialMetricsInputSchema = z.object({
  currency: z.string().min(1).default("USD"),
  periodLabel: z.string().min(1),
  daysInPeriod: z.number().int().positive().default(30),
  accountingBasis: z.enum(["cash", "accrual", "mixed"]).default("accrual"),
  dataStatus: z.enum(["actual", "budget", "forecast", "estimate"]).default("actual"),
  revenue: z.number().nonnegative(),
  cogs: z.number().nonnegative(),
  operatingExpenses: z.number().nonnegative(),
  variableCosts: z.number().nonnegative().optional(),
  fixedCosts: z.number().nonnegative().optional(),
  otherIncome: z.number().nonnegative().default(0),
  otherExpenses: z.number().nonnegative().default(0),
  currentAssets: z.number().nonnegative().optional(),
  currentLiabilities: z.number().nonnegative().optional(),
  averageAccountsReceivable: z.number().nonnegative().optional(),
  creditSales: z.number().nonnegative().optional(),
  averageAccountsPayable: z.number().nonnegative().optional(),
  creditPurchases: z.number().nonnegative().optional(),
  averageInventory: z.number().nonnegative().optional(),
});

export type FinancialMetricsInput = z.infer<typeof FinancialMetricsInputSchema>;

export interface FinancialMetricsResult {
  currency: string;
  periodLabel: string;
  accountingBasis: "cash" | "accrual" | "mixed";
  dataStatus: "actual" | "budget" | "forecast" | "estimate";
  grossProfit: number;
  grossMarginPercent: number | null;
  operatingProfit: number;
  operatingMarginPercent: number | null;
  netProfit: number;
  netMarginPercent: number | null;
  contributionMarginRatio: number | null;
  breakEvenRevenue: number | null;
  currentRatio: number | null;
  dsoDays: number | null;
  dpoDays: number | null;
  inventoryDays: number | null;
  cashConversionCycleDays: number | null;
  formulas: Record<string, string>;
  warnings: string[];
  disclaimer: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function calculateFinancialMetrics(
  rawInput: FinancialMetricsInput,
): FinancialMetricsResult {
  const input = FinancialMetricsInputSchema.parse(rawInput);
  const warnings: string[] = [];

  if (input.accountingBasis === "mixed") {
    warnings.push(
      "Mixed cash/accrual accounting basis detected: reconcile timing differences before management sign-off.",
    );
  }

  const grossProfit = round2(input.revenue - input.cogs);
  const grossMarginPercent =
    input.revenue > 0 ? round2((grossProfit / input.revenue) * 100) : null;
  if (input.revenue === 0) {
    warnings.push("Revenue is 0; margin percentages cannot be divided by zero.");
  }

  const operatingProfit = round2(grossProfit - input.operatingExpenses);
  const operatingMarginPercent =
    input.revenue > 0 ? round2((operatingProfit / input.revenue) * 100) : null;

  const totalIncome = input.revenue + input.otherIncome;
  const totalExpenses = input.cogs + input.operatingExpenses + input.otherExpenses;
  const netProfit = round2(totalIncome - totalExpenses);
  const netMarginPercent =
    totalIncome > 0 ? round2((netProfit / totalIncome) * 100) : null;

  let contributionMarginRatio: number | null = null;
  let breakEvenRevenue: number | null = null;

  if (input.variableCosts !== undefined && input.revenue > 0) {
    contributionMarginRatio = round2(
      ((input.revenue - input.variableCosts) / input.revenue) * 10000,
    ) / 10000;
    if (input.fixedCosts !== undefined) {
      if (contributionMarginRatio > 0) {
        breakEvenRevenue = round2(input.fixedCosts / contributionMarginRatio);
      } else {
        warnings.push(
          "Contribution margin ratio is <= 0; break-even revenue is unreachable under current unit economics.",
        );
      }
    }
  }

  let currentRatio: number | null = null;
  if (
    input.currentAssets !== undefined &&
    input.currentLiabilities !== undefined
  ) {
    if (input.currentLiabilities > 0) {
      currentRatio = round2(input.currentAssets / input.currentLiabilities);
    } else {
      warnings.push("Current liabilities are 0; current ratio is undefined.");
    }
  }

  const dsoDays =
    input.averageAccountsReceivable !== undefined &&
    input.creditSales !== undefined &&
    input.creditSales > 0
      ? round2(
          (input.averageAccountsReceivable / input.creditSales) *
            input.daysInPeriod,
        )
      : null;

  const dpoDays =
    input.averageAccountsPayable !== undefined &&
    input.creditPurchases !== undefined &&
    input.creditPurchases > 0
      ? round2(
          (input.averageAccountsPayable / input.creditPurchases) *
            input.daysInPeriod,
        )
      : null;

  const inventoryDays =
    input.averageInventory !== undefined && input.cogs > 0
      ? round2((input.averageInventory / input.cogs) * input.daysInPeriod)
      : null;

  const cashConversionCycleDays =
    dsoDays !== null && dpoDays !== null && inventoryDays !== null
      ? round2(inventoryDays + dsoDays - dpoDays)
      : null;

  return {
    currency: input.currency,
    periodLabel: input.periodLabel,
    accountingBasis: input.accountingBasis,
    dataStatus: input.dataStatus,
    grossProfit,
    grossMarginPercent,
    operatingProfit,
    operatingMarginPercent,
    netProfit,
    netMarginPercent,
    contributionMarginRatio,
    breakEvenRevenue,
    currentRatio,
    dsoDays,
    dpoDays,
    inventoryDays,
    cashConversionCycleDays,
    formulas: {
      grossProfit: `${input.revenue} - ${input.cogs} = ${grossProfit}`,
      grossMarginPercent:
        grossMarginPercent !== null
          ? `(${grossProfit} / ${input.revenue}) * 100 = ${grossMarginPercent}%`
          : "N/A (Revenue = 0)",
      operatingProfit: `${grossProfit} - ${input.operatingExpenses} = ${operatingProfit}`,
      netProfit: `${totalIncome} - ${totalExpenses} = ${netProfit}`,
      breakEvenRevenue:
        breakEvenRevenue !== null
          ? `${input.fixedCosts} / ${contributionMarginRatio} = ${breakEvenRevenue}`
          : "Requires variableCosts > 0 and fixedCosts",
      currentRatio:
        currentRatio !== null
          ? `${input.currentAssets} / ${input.currentLiabilities} = ${currentRatio}`
          : "Not provided",
      dsoDays:
        dsoDays !== null
          ? `(${input.averageAccountsReceivable} / ${input.creditSales}) * ${input.daysInPeriod} = ${dsoDays} days`
          : "Not provided",
      dpoDays:
        dpoDays !== null
          ? `(${input.averageAccountsPayable} / ${input.creditPurchases}) * ${input.daysInPeriod} = ${dpoDays} days`
          : "Not provided",
      inventoryDays:
        inventoryDays !== null
          ? `(${input.averageInventory} / ${input.cogs}) * ${input.daysInPeriod} = ${inventoryDays} days`
          : "Not provided",
    },
    warnings,
    disclaimer:
      "Deterministic managerial calculation for operational planning only; not regulated financial, tax, audit, or legal advice.",
  };
}

export const CashFlowPeriodInputSchema = z.object({
  periodLabel: z.string().min(1),
  inflows: z.number().nonnegative(),
  outflows: z.number().nonnegative(),
  inflowBreakdown: z.record(z.string(), z.number().nonnegative()).optional(),
  outflowBreakdown: z.record(z.string(), z.number().nonnegative()).optional(),
});

export const CashFlowForecastInputSchema = z.object({
  currency: z.string().min(1).default("USD"),
  openingCash: z.number(),
  minimumCashBuffer: z.number().default(0),
  dataStatus: z.enum(["actual", "budget", "forecast", "estimate"]).default("forecast"),
  periods: z.array(CashFlowPeriodInputSchema).min(1),
});

export interface CashFlowPeriodRow {
  periodLabel: string;
  openingCash: number;
  inflows: number;
  outflows: number;
  netCashFlow: number;
  closingCash: number;
  belowBuffer: boolean;
  negativeCash: boolean;
}

export interface CashFlowForecastResult {
  currency: string;
  dataStatus: "actual" | "budget" | "forecast" | "estimate";
  initialOpeningCash: number;
  finalClosingCash: number;
  totalInflows: number;
  totalOutflows: number;
  netCashChange: number;
  minimumClosingCash: number;
  lowestPeriodLabel: string;
  reconciled: boolean;
  liquidityAlerts: string[];
  periods: CashFlowPeriodRow[];
  disclaimer: string;
}

export function calculateCashFlowForecast(
  rawInput: z.infer<typeof CashFlowForecastInputSchema>,
): CashFlowForecastResult {
  const input = CashFlowForecastInputSchema.parse(rawInput);
  const periods: CashFlowPeriodRow[] = [];
  const liquidityAlerts: string[] = [];

  let runningCash = round2(input.openingCash);
  let totalInflows = 0;
  let totalOutflows = 0;
  let minimumClosingCash = runningCash;
  let lowestPeriodLabel = input.periods[0]!.periodLabel;

  for (const p of input.periods) {
    const openingCash = runningCash;
    const inflows = round2(p.inflows);
    const outflows = round2(p.outflows);
    const netCashFlow = round2(inflows - outflows);
    const closingCash = round2(openingCash + inflows - outflows);

    if (p.inflowBreakdown) {
      const sum = round2(
        Object.values(p.inflowBreakdown).reduce((a, b) => a + b, 0),
      );
      if (Math.abs(sum - inflows) > 0.05) {
        throw new MatrixError({
          code: "VALIDATION_ERROR",
          message: `Inflow breakdown (${sum}) does not reconcile to total inflows (${inflows}) in period "${p.periodLabel}".`,
        });
      }
    }
    if (p.outflowBreakdown) {
      const sum = round2(
        Object.values(p.outflowBreakdown).reduce((a, b) => a + b, 0),
      );
      if (Math.abs(sum - outflows) > 0.05) {
        throw new MatrixError({
          code: "VALIDATION_ERROR",
          message: `Outflow breakdown (${sum}) does not reconcile to total outflows (${outflows}) in period "${p.periodLabel}".`,
        });
      }
    }

    const negativeCash = closingCash < 0;
    const belowBuffer = closingCash < input.minimumCashBuffer;

    if (negativeCash) {
      liquidityAlerts.push(
        `LIQUIDITY DEFICIT in ${p.periodLabel}: closing cash ${closingCash} ${input.currency}.`,
      );
    } else if (belowBuffer) {
      liquidityAlerts.push(
        `BUFFER BREACH in ${p.periodLabel}: closing cash ${closingCash} < minimum buffer ${input.minimumCashBuffer} ${input.currency}.`,
      );
    }

    if (periods.length === 0 || closingCash < minimumClosingCash) {
      minimumClosingCash = closingCash;
      lowestPeriodLabel = p.periodLabel;
    }

    periods.push({
      periodLabel: p.periodLabel,
      openingCash,
      inflows,
      outflows,
      netCashFlow,
      closingCash,
      belowBuffer,
      negativeCash,
    });

    totalInflows = round2(totalInflows + inflows);
    totalOutflows = round2(totalOutflows + outflows);
    runningCash = closingCash;
  }

  const finalClosingCash = periods[periods.length - 1]!.closingCash;
  const expectedClosing = round2(
    input.openingCash + totalInflows - totalOutflows,
  );
  const reconciled = Math.abs(finalClosingCash - expectedClosing) <= 0.02;

  return {
    currency: input.currency,
    dataStatus: input.dataStatus,
    initialOpeningCash: round2(input.openingCash),
    finalClosingCash,
    totalInflows,
    totalOutflows,
    netCashChange: round2(totalInflows - totalOutflows),
    minimumClosingCash,
    lowestPeriodLabel,
    reconciled,
    liquidityAlerts,
    periods,
    disclaimer:
      "Cash-flow forecast uses user-supplied assumptions and deterministic roll-forward arithmetic (`Closing[t] = Opening[t] + Inflows[t] - Outflows[t]`).",
  };
}
