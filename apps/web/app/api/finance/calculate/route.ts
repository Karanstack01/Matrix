import { NextResponse } from "next/server";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  calculateFinancialMetrics,
  FinancialMetricsInputSchema,
} from "@matrix/finance/calculator";

export const POST = withApiHandler(async (req) => {
  await requireApiAuth(req);
  const input = await parseValidatedBody(req, FinancialMetricsInputSchema);
  const result = calculateFinancialMetrics(input);
  return NextResponse.json({ result });
});
