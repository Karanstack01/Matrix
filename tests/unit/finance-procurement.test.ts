import { describe, expect, it } from "vitest";
import {
  calculateCashFlowForecast,
  calculateFinancialMetrics,
} from "@matrix/finance/calculator";
import { runCashFlowScenarios } from "@matrix/finance/scenarios";
import { evaluateProcurementQuotes } from "@matrix/procurement/landed-cost";

describe("Deterministic Finance Engine", () => {
  it("computes gross, operating, net margins, break-even, and working capital days accurately", () => {
    const res = calculateFinancialMetrics({
      currency: "INR",
      periodLabel: "Q3 FY26",
      daysInPeriod: 90,
      accountingBasis: "accrual",
      dataStatus: "actual",
      revenue: 1_000_000,
      cogs: 600_000,
      operatingExpenses: 200_000,
      variableCosts: 600_000,
      fixedCosts: 200_000,
      otherIncome: 0,
      otherExpenses: 0,
      currentAssets: 500_000,
      currentLiabilities: 250_000,
      averageAccountsReceivable: 150_000,
      creditSales: 900_000,
      averageAccountsPayable: 100_000,
      creditPurchases: 600_000,
      averageInventory: 120_000,
    });

    expect(res.grossProfit).toBe(400_000);
    expect(res.grossMarginPercent).toBe(40);
    expect(res.operatingProfit).toBe(200_000);
    expect(res.netProfit).toBe(200_000);
    expect(res.contributionMarginRatio).toBe(0.4);
    expect(res.breakEvenRevenue).toBe(500_000);
    expect(res.currentRatio).toBe(2);
    expect(res.dsoDays).toBe(15);
    expect(res.dpoDays).toBe(15);
    expect(res.inventoryDays).toBe(18);
    expect(res.cashConversionCycleDays).toBe(18);
  });

  it("handles zero revenue safely without NaN or Infinity", () => {
    const res = calculateFinancialMetrics({
      currency: "USD",
      periodLabel: "Pre-launch",
      daysInPeriod: 30,
      accountingBasis: "cash",
      dataStatus: "estimate",
      revenue: 0,
      cogs: 0,
      operatingExpenses: 5000,
      otherIncome: 0,
      otherExpenses: 0,
    });

    expect(res.grossMarginPercent).toBeNull();
    expect(res.netProfit).toBe(-5000);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("reconciles multi-period cash flow and flags buffer/deficit alerts", () => {
    const forecast = calculateCashFlowForecast({
      currency: "INR",
      openingCash: 500_000,
      minimumCashBuffer: 150_000,
      dataStatus: "forecast",
      periods: [
        { periodLabel: "Days 1-30", inflows: 300_000, outflows: 250_000 },
        { periodLabel: "Days 31-60", inflows: 100_000, outflows: 500_000 },
        { periodLabel: "Days 61-90", inflows: 200_000, outflows: 250_000 },
      ],
    });

    expect(forecast.reconciled).toBe(true);
    expect(forecast.periods[0]!.closingCash).toBe(550_000);
    expect(forecast.periods[1]!.openingCash).toBe(550_000);
    expect(forecast.periods[1]!.closingCash).toBe(150_000);
    expect(forecast.periods[2]!.closingCash).toBe(100_000);
    expect(forecast.periods[2]!.belowBuffer).toBe(true);
    expect(forecast.liquidityAlerts.some((a) => a.includes("BUFFER BREACH"))).toBe(
      true,
    );
  });

  it("rejects non-reconciling inflow breakdowns", () => {
    expect(() =>
      calculateCashFlowForecast({
        currency: "USD",
        openingCash: 1000,
        minimumCashBuffer: 0,
        dataStatus: "forecast",
        periods: [
          {
            periodLabel: "Month 1",
            inflows: 500,
            outflows: 200,
            inflowBreakdown: { sales: 300 }, // does not sum to 500
          },
        ],
      }),
    ).toThrow(/does not reconcile/i);
  });

  it("simulates 10% revenue downside scenario accurately", () => {
    const sim = runCashFlowScenarios(
      {
        currency: "USD",
        openingCash: 10_000,
        minimumCashBuffer: 2_000,
        dataStatus: "forecast",
        periods: [
          { periodLabel: "M1", inflows: 10_000, outflows: 8_000 },
          { periodLabel: "M2", inflows: 10_000, outflows: 8_000 },
        ],
      },
      [
        {
          name: "10% Inflow Decline",
          inflowMultiplier: 0.9,
          outflowMultiplier: 1,
          inflowDelayPeriods: 0,
        },
      ],
    );

    expect(sim.base.finalClosingCash).toBe(14_000);
    expect(sim.scenarios[0]!.forecast.finalClosingCash).toBe(12_000);
    expect(sim.scenarios[0]!.deltaVsBaseFinalCash).toBe(-2_000);
  });
});

describe("Deterministic Procurement Landed-Cost Engine", () => {
  it("ranks suppliers by effective accepted-unit cost rather than headline unit price", () => {
    const result = evaluateProcurementQuotes([
      {
        supplierName: "CheapHeadline Co",
        materialSpec: "Steel Coil 2mm",
        quantity: 1000,
        unit: "kg",
        currency: "USD",
        unitPrice: 10, // $10,000 material
        freightCost: 2000,
        nonRecoverableTaxAndDuties: 500,
        insuranceCost: 0,
        handlingCost: 0,
        packagingCost: 0,
        otherAttributableCosts: 0,
        expectedRejectionRatePercent: 10, // 900 accepted units!
        reworkCostPerRejectedUnit: 5,
        paymentTermsDays: 0,
        annualCostOfCapitalPercent: 12,
        certifications: [],
        isIndicativeBenchmark: false,
      },
      {
        supplierName: "ReliableVendor Ltd",
        materialSpec: "Steel Coil 2mm",
        quantity: 1000,
        unit: "kg",
        currency: "USD",
        unitPrice: 10.5, // higher headline price
        freightCost: 500,
        nonRecoverableTaxAndDuties: 200,
        insuranceCost: 0,
        handlingCost: 0,
        packagingCost: 0,
        otherAttributableCosts: 0,
        expectedRejectionRatePercent: 1, // 990 accepted units
        reworkCostPerRejectedUnit: 0,
        paymentTermsDays: 60,
        annualCostOfCapitalPercent: 12,
        certifications: ["ISO-9001"],
        isIndicativeBenchmark: false,
      },
    ]);

    expect(result.recommendedSupplier).toBe("ReliableVendor Ltd");
    const cheap = result.comparisons.find((c) => c.supplierName === "CheapHeadline Co")!;
    const reliable = result.comparisons.find((c) => c.supplierName === "ReliableVendor Ltd")!;
    expect(cheap.totalLandedCost).toBe(12_500);
    expect(cheap.acceptedUnits).toBe(900);
    expect(reliable.effectiveAcceptedUnitCost).toBeLessThan(
      cheap.effectiveAcceptedUnitCost,
    );
    expect(cheap.missingFieldsChecklist).toContain("Quality certifications (COA/ISO)");
  });
});
