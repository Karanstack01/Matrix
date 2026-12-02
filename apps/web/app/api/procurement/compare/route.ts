import { NextResponse } from "next/server";
import { z } from "zod";
import {
  parseValidatedBody,
  requireApiAuth,
  withApiHandler,
} from "@matrix/api/handlers";
import {
  evaluateProcurementQuotes,
  SupplierQuoteSchema,
} from "@matrix/procurement/landed-cost";

const ProcurementCompareSchema = z.object({
  quotes: z.array(SupplierQuoteSchema).min(1),
});

export const POST = withApiHandler(async (req) => {
  await requireApiAuth(req);
  const body = await parseValidatedBody(req, ProcurementCompareSchema);
  const result = evaluateProcurementQuotes(body.quotes);
  return NextResponse.json({ result });
});
