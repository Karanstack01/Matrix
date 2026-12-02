"use client";

import { useMemo, useState } from "react";
import { Calculator, CheckCircle2, Download, PackageCheck, TrendingUp } from "lucide-react";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { calculateFinancialMetrics } from "@matrix/finance/calculator";
import { runCashFlowScenarios } from "@matrix/finance/scenarios";
import { evaluateProcurementQuotes } from "@matrix/procurement/landed-cost";

export default function FinanceProcurementWorkbench() {
  const [tab, setTab] = useState<"finance" | "cashflow" | "procurement">("finance");
  const [serverVerified, setServerVerified] = useState<string | null>(null);

  // Finance Metrics State
  const [currency, setCurrency] = useState("INR");
  const [revenue, setRevenue] = useState(1000000);
  const [cogs, setCogs] = useState(620000);
  const [opex, setOpex] = useState(210000);
  const [fixedCosts, setFixedCosts] = useState(210000);
  const [variableCosts, setVariableCosts] = useState(620000);

  // Cash Flow State
  const [openingCash, setOpeningCash] = useState(500000);
  const [buffer, setBuffer] = useState(150000);
  const [inflows1, setInflows1] = useState(400000);
  const [outflows1, setOutflows1] = useState(320000);
  const [inflows2, setInflows2] = useState(250000);
  const [outflows2, setOutflows2] = useState(480000);
  const [inflows3, setInflows3] = useState(450000);
  const [outflows3, setOutflows3] = useState(300000);

  // Procurement State
  const [qty, setQty] = useState(1000);
  const [priceA, setPriceA] = useState(100);
  const [freightA, setFreightA] = useState(12000);
  const [rejA, setRejA] = useState(5);
  const [priceB, setPriceB] = useState(104);
  const [freightB, setFreightB] = useState(4000);
  const [rejB, setRejB] = useState(1);

  // Instant zero-lag deterministic computation
  const finResult = useMemo(() => {
    try {
      return calculateFinancialMetrics({
        currency: currency || "INR",
        periodLabel: "Current Period",
        daysInPeriod: 30,
        accountingBasis: "accrual",
        dataStatus: "actual",
        revenue: Math.max(0, revenue),
        cogs: Math.max(0, cogs),
        operatingExpenses: Math.max(0, opex),
        variableCosts: Math.max(0, variableCosts),
        fixedCosts: Math.max(0, fixedCosts),
        otherIncome: 0,
        otherExpenses: 0,
      });
    } catch {
      return null;
    }
  }, [currency, revenue, cogs, opex, variableCosts, fixedCosts]);

  const cfResult = useMemo(() => {
    try {
      return runCashFlowScenarios(
        {
          currency: currency || "INR",
          openingCash,
          minimumCashBuffer: buffer,
          dataStatus: "forecast",
          periods: [
            { periodLabel: "Days 1-30", inflows: Math.max(0, inflows1), outflows: Math.max(0, outflows1) },
            { periodLabel: "Days 31-60", inflows: Math.max(0, inflows2), outflows: Math.max(0, outflows2) },
            { periodLabel: "Days 61-90", inflows: Math.max(0, inflows3), outflows: Math.max(0, outflows3) },
          ],
        },
        [
          { name: "Downside (-10% Inflows)", inflowMultiplier: 0.9, outflowMultiplier: 1.0, inflowDelayPeriods: 0 },
          { name: "Upside (+10% Inflows)", inflowMultiplier: 1.1, outflowMultiplier: 1.0, inflowDelayPeriods: 0 },
        ],
      );
    } catch {
      return null;
    }
  }, [currency, openingCash, buffer, inflows1, outflows1, inflows2, outflows2, inflows3, outflows3]);

  const procResult = useMemo(() => {
    try {
      return evaluateProcurementQuotes([
        {
          supplierName: "Supplier A",
          materialSpec: "Industrial Raw Material",
          quantity: Math.max(1, qty),
          unit: "kg",
          currency: currency || "INR",
          unitPrice: Math.max(0, priceA),
          freightCost: Math.max(0, freightA),
          nonRecoverableTaxAndDuties: 0,
          insuranceCost: 0,
          handlingCost: 0,
          packagingCost: 0,
          otherAttributableCosts: 0,
          expectedRejectionRatePercent: Math.min(99, Math.max(0, rejA)),
          reworkCostPerRejectedUnit: 0,
          paymentTermsDays: 30,
          annualCostOfCapitalPercent: 12,
          certifications: [],
          isIndicativeBenchmark: false,
        },
        {
          supplierName: "Supplier B",
          materialSpec: "Industrial Raw Material",
          quantity: Math.max(1, qty),
          unit: "kg",
          currency: currency || "INR",
          unitPrice: Math.max(0, priceB),
          freightCost: Math.max(0, freightB),
          nonRecoverableTaxAndDuties: 0,
          insuranceCost: 0,
          handlingCost: 0,
          packagingCost: 0,
          otherAttributableCosts: 0,
          expectedRejectionRatePercent: Math.min(99, Math.max(0, rejB)),
          reworkCostPerRejectedUnit: 0,
          paymentTermsDays: 45,
          annualCostOfCapitalPercent: 12,
          certifications: [],
          isIndicativeBenchmark: false,
        },
      ]);
    } catch {
      return null;
    }
  }, [currency, qty, priceA, freightA, rejA, priceB, freightB, rejB]);

  const verifyOnServer = async () => {
    setServerVerified("Verifying...");
    const endpoint =
      tab === "finance"
        ? "/api/finance/calculate"
        : tab === "cashflow"
          ? "/api/finance/cashflow"
          : "/api/procurement/compare";
    const payload =
      tab === "finance"
        ? {
            currency,
            periodLabel: "Current Period",
            daysInPeriod: 30,
            accountingBasis: "accrual",
            dataStatus: "actual",
            revenue,
            cogs,
            operatingExpenses: opex,
            variableCosts,
            fixedCosts,
          }
        : tab === "cashflow"
          ? {
              currency,
              openingCash,
              minimumCashBuffer: buffer,
              dataStatus: "forecast",
              periods: [
                { periodLabel: "Days 1-30", inflows: inflows1, outflows: outflows1 },
                { periodLabel: "Days 31-60", inflows: inflows2, outflows: outflows2 },
                { periodLabel: "Days 61-90", inflows: inflows3, outflows: outflows3 },
              ],
            }
          : {
              quotes: [
                {
                  supplierName: "Supplier A",
                  materialSpec: "Industrial Raw Material",
                  quantity: qty,
                  unit: "kg",
                  currency,
                  unitPrice: priceA,
                  freightCost: freightA,
                  expectedRejectionRatePercent: rejA,
                  paymentTermsDays: 30,
                },
                {
                  supplierName: "Supplier B",
                  materialSpec: "Industrial Raw Material",
                  quantity: qty,
                  unit: "kg",
                  currency,
                  unitPrice: priceB,
                  freightCost: freightB,
                  expectedRejectionRatePercent: rejB,
                  paymentTermsDays: 45,
                },
              ],
            };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setServerVerified(
      res.ok ? "Server Zod & deterministic engine verified" : "Server validation failed",
    );
  };

  const exportJsonToXlsx = async (title: string, payload: unknown) => {
    const res = await fetch("/api/documents/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        format: "xlsx",
        markdownContent: JSON.stringify(payload, null, 2),
      }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/\s+/g, "-")}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <WorkspaceShell
      title="Finance & Procurement Deterministic Workbench"
      subtitle="Instant live deterministic calculations + server verification"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243327] pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTab("finance");
                setServerVerified(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition active:scale-[0.97] ${
                tab === "finance"
                  ? "bg-[#c6f879] text-[#0b140a]"
                  : "border border-[#27382a] bg-[#121b14] text-[#9fb5a1] hover:text-white"
              }`}
            >
              <Calculator size={15} /> Margin &amp; Break-Even
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("cashflow");
                setServerVerified(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition active:scale-[0.97] ${
                tab === "cashflow"
                  ? "bg-[#c6f879] text-[#0b140a]"
                  : "border border-[#27382a] bg-[#121b14] text-[#9fb5a1] hover:text-white"
              }`}
            >
              <TrendingUp size={15} /> 90-Day Cash Flow &amp; Scenarios
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("procurement");
                setServerVerified(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition active:scale-[0.97] ${
                tab === "procurement"
                  ? "bg-[#c6f879] text-[#0b140a]"
                  : "border border-[#27382a] bg-[#121b14] text-[#9fb5a1] hover:text-white"
              }`}
            >
              <PackageCheck size={15} /> Procurement Landed Cost
            </button>
          </div>

          <button
            type="button"
            onClick={verifyOnServer}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#324635] bg-[#141f16] px-3 py-2 text-xs font-bold text-[#c6f879] hover:border-[#c6f879] active:scale-[0.98]"
          >
            <CheckCircle2 size={14} /> {serverVerified || "Verify on Server API"}
          </button>
        </div>

        {tab === "finance" && finResult && (
          <div className="instant-fade grid gap-6 md:grid-cols-2">
            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
              <h2 className="text-lg font-bold">Deterministic Profitability Inputs</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="block">
                  <span className="text-[#8ea592]">Currency</span>
                  <input value={currency} onChange={(e) => setCurrency(e.target.value)} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
                <label className="block">
                  <span className="text-[#8ea592]">Revenue</span>
                  <input type="number" value={revenue} onChange={(e) => setRevenue(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
                <label className="block">
                  <span className="text-[#8ea592]">COGS</span>
                  <input type="number" value={cogs} onChange={(e) => setCogs(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
                <label className="block">
                  <span className="text-[#8ea592]">Operating Expenses</span>
                  <input type="number" value={opex} onChange={(e) => setOpex(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
                <label className="block">
                  <span className="text-[#8ea592]">Variable Costs</span>
                  <input type="number" value={variableCosts} onChange={(e) => setVariableCosts(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
                <label className="block">
                  <span className="text-[#8ea592]">Fixed Costs</span>
                  <input type="number" value={fixedCosts} onChange={(e) => setFixedCosts(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2">
                <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                  <div className="font-mono-label text-[9px] text-[#7e9582]">GROSS MARGIN</div>
                  <div className="mt-1 text-lg font-extrabold text-[#c6f879]">
                    {finResult.grossMarginPercent ?? "N/A"}%
                  </div>
                </div>
                <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                  <div className="font-mono-label text-[9px] text-[#7e9582]">NET PROFIT</div>
                  <div className="mt-1 text-lg font-extrabold text-white">
                    {finResult.netProfit.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                  <div className="font-mono-label text-[9px] text-[#7e9582]">BREAK-EVEN</div>
                  <div className="mt-1 text-lg font-extrabold text-white">
                    {finResult.breakEvenRevenue?.toLocaleString() ?? "N/A"}
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#c6f879]">Live Formula Breakdown</h3>
                <button onClick={() => exportJsonToXlsx("Financial Metrics", finResult)} className="inline-flex items-center gap-1 text-xs text-[#9cb39f] hover:text-[#c6f879]">
                  <Download size={13} /> Export XLSX
                </button>
              </div>
              <pre className="mt-4 max-h-80 overflow-auto rounded-lg bg-[#090e0a] p-4 font-mono-label text-[11px] text-[#dce8da]">
                {JSON.stringify(finResult, null, 2)}
              </pre>
            </div>
          </div>
        )}

        {tab === "cashflow" && cfResult && (
          <div className="instant-fade grid gap-6 md:grid-cols-2">
            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
              <h2 className="text-lg font-bold">90-Day Forecast Periods</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="block"><span className="text-[#8ea592]">Opening Cash</span><input type="number" value={openingCash} onChange={(e) => setOpeningCash(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">Minimum Cash Buffer</span><input type="number" value={buffer} onChange={(e) => setBuffer(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">P1 Inflows</span><input type="number" value={inflows1} onChange={(e) => setInflows1(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">P1 Outflows</span><input type="number" value={outflows1} onChange={(e) => setOutflows1(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">P2 Inflows</span><input type="number" value={inflows2} onChange={(e) => setInflows2(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">P2 Outflows</span><input type="number" value={outflows2} onChange={(e) => setOutflows2(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">P3 Inflows</span><input type="number" value={inflows3} onChange={(e) => setInflows3(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">P3 Outflows</span><input type="number" value={outflows3} onChange={(e) => setOutflows3(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2">
                <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                  <div className="font-mono-label text-[9px] text-[#7e9582]">BASE CLOSING CASH</div>
                  <div className="mt-1 text-lg font-extrabold text-[#c6f879]">
                    {cfResult.base.finalClosingCash.toLocaleString()} {currency}
                  </div>
                </div>
                <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                  <div className="font-mono-label text-[9px] text-[#7e9582]">DOWNSIDE (-10%)</div>
                  <div className="mt-1 text-lg font-extrabold text-amber-300">
                    {cfResult.scenarios[0]?.forecast.finalClosingCash.toLocaleString()} {currency}
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#c6f879]">Reconciled Cash Roll-Forward</h3>
                <button onClick={() => exportJsonToXlsx("Cashflow Forecast", cfResult)} className="inline-flex items-center gap-1 text-xs text-[#9cb39f] hover:text-[#c6f879]">
                  <Download size={13} /> Export XLSX
                </button>
              </div>
              <pre className="mt-4 max-h-80 overflow-auto rounded-lg bg-[#090e0a] p-4 font-mono-label text-[11px] text-[#dce8da]">
                {JSON.stringify(cfResult, null, 2)}
              </pre>
            </div>
          </div>
        )}

        {tab === "procurement" && procResult && (
          <div className="instant-fade grid gap-6 md:grid-cols-2">
            <div className="space-y-4 rounded-xl border border-[#263629] bg-[#101812] p-6">
              <h2 className="text-lg font-bold">Supplier Landed-Cost Normalizer</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="col-span-2 block">
                  <span className="text-[#8ea592]">Order Quantity (kg)</span>
                  <input type="number" value={qty} onChange={(e) => setQty(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" />
                </label>
                <label className="block"><span className="text-[#8ea592]">Supplier A Unit Price</span><input type="number" value={priceA} onChange={(e) => setPriceA(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">Supplier B Unit Price</span><input type="number" value={priceB} onChange={(e) => setPriceB(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">Supplier A Freight</span><input type="number" value={freightA} onChange={(e) => setFreightA(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">Supplier B Freight</span><input type="number" value={freightB} onChange={(e) => setFreightB(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">Supplier A Rejection %</span><input type="number" value={rejA} onChange={(e) => setRejA(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
                <label className="block"><span className="text-[#8ea592]">Supplier B Rejection %</span><input type="number" value={rejB} onChange={(e) => setRejB(Number(e.target.value))} className="mt-1 h-9 w-full rounded border border-[#2d3f30] bg-[#0a100c] px-2.5 text-white" /></label>
              </div>
              <div className="rounded-lg border border-[#243427] bg-[#0b110d] p-3">
                <div className="font-mono-label text-[9px] text-[#7e9582]">RECOMMENDED SUPPLIER (LOWEST EFFECTIVE ACCEPTED UNIT COST)</div>
                <div className="mt-1 text-lg font-extrabold text-[#c6f879]">
                  {procResult.recommendedSupplier} (saves {procResult.savingsVsHighestEffectiveUnitCost} {currency}/unit)
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-[#263629] bg-[#101812] p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#c6f879]">Normalized Landed-Cost Comparison</h3>
                <button onClick={() => exportJsonToXlsx("Procurement Comparison", procResult)} className="inline-flex items-center gap-1 text-xs text-[#9cb39f] hover:text-[#c6f879]">
                  <Download size={13} /> Export XLSX
                </button>
              </div>
              <pre className="mt-4 max-h-80 overflow-auto rounded-lg bg-[#090e0a] p-4 font-mono-label text-[11px] text-[#dce8da]">
                {JSON.stringify(procResult, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
