import { z } from "zod";
import {
  calculateCashFlowForecast,
  CashFlowForecastInputSchema,
  type CashFlowForecastResult,
} from "./calculator";

export const ScenarioModifierSchema = z.object({
  name: z.string().min(1),
  inflowMultiplier: z.number().nonnegative().default(1),
  outflowMultiplier: z.number().nonnegative().default(1),
  inflowDelayPeriods: z.number().int().nonnegative().default(0),
});

export type ScenarioModifier = z.infer<typeof ScenarioModifierSchema>;

export interface CashFlowScenarioComparison {
  name: string;
  assumptionSummary: string;
  forecast: CashFlowForecastResult;
  deltaVsBaseFinalCash: number;
}

export function runCashFlowScenarios(
  baseInput: z.infer<typeof CashFlowForecastInputSchema>,
  scenarios: ScenarioModifier[],
): {
  base: CashFlowForecastResult;
  scenarios: CashFlowScenarioComparison[];
} {
  const parsedBase = CashFlowForecastInputSchema.parse(baseInput);
  const baseResult = calculateCashFlowForecast(parsedBase);

  const results: CashFlowScenarioComparison[] = scenarios.map((sc) => {
    const mod = ScenarioModifierSchema.parse(sc);
    const modifiedPeriods = parsedBase.periods.map((p, idx) => {
      const delayedSource =
        mod.inflowDelayPeriods > 0
          ? idx >= mod.inflowDelayPeriods
            ? parsedBase.periods[idx - mod.inflowDelayPeriods]!.inflows
            : 0
          : p.inflows;

      return {
        periodLabel: p.periodLabel,
        inflows: Math.round(delayedSource * mod.inflowMultiplier * 100) / 100,
        outflows: Math.round(p.outflows * mod.outflowMultiplier * 100) / 100,
      };
    });

    const forecast = calculateCashFlowForecast({
      ...parsedBase,
      dataStatus: "forecast",
      periods: modifiedPeriods,
    });

    return {
      name: mod.name,
      assumptionSummary: `Inflows × ${mod.inflowMultiplier}, Outflows × ${mod.outflowMultiplier}, Inflow delay ${mod.inflowDelayPeriods} period(s)`,
      forecast,
      deltaVsBaseFinalCash:
        Math.round(
          (forecast.finalClosingCash - baseResult.finalClosingCash) * 100,
        ) / 100,
    };
  });

  return {
    base: baseResult,
    scenarios: results,
  };
}
