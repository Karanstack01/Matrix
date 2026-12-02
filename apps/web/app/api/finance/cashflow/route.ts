import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  calculateCashFlowForecast,
  CashFlowForecastInputSchema,
} from "@matrix/finance/calculator";
import {
  runCashFlowScenarios,
  ScenarioModifierSchema,
} from "@matrix/finance/scenarios";

const CashflowRequestSchema = CashFlowForecastInputSchema.extend({
  scenarios: z.array(ScenarioModifierSchema).optional(),
});

export const POST = withApiHandler(async (req) => {
  await requireApiAuth(req);
  const body = await parseValidatedBody(req, CashflowRequestSchema);
  if (body.scenarios && body.scenarios.length > 0) {
    const result = runCashFlowScenarios(body, body.scenarios);
    return NextResponse.json({ result });
  }
  const result = calculateCashFlowForecast(body);
  return NextResponse.json({ result });
});
