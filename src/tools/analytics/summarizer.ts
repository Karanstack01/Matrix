import { z } from "zod";

export const AnalyticsDatasetSchema = z.object({
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))),
  numericColumns: z.array(z.string()).optional(),
  groupByColumn: z.string().optional(),
});

export function summarizeTabularData(rawInput: z.infer<typeof AnalyticsDatasetSchema>) {
  const input = AnalyticsDatasetSchema.parse(rawInput);
  const rowCount = input.rows.length;
  if (rowCount === 0) {
    return { rowCount: 0, columnStats: {}, groups: {} };
  }

  const allCols = Array.from(
    new Set(input.rows.flatMap((r) => Object.keys(r))),
  );
  const numericCols =
    input.numericColumns ??
    allCols.filter((col) =>
      input.rows.some((r) => typeof r[col] === "number"),
    );

  const columnStats: Record<
    string,
    { count: number; sum: number; avg: number; min: number; max: number }
  > = {};

  for (const col of numericCols) {
    const nums = input.rows
      .map((r) => r[col])
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (nums.length === 0) continue;
    const sum = nums.reduce((a, b) => a + b, 0);
    columnStats[col] = {
      count: nums.length,
      sum: Math.round(sum * 100) / 100,
      avg: Math.round((sum / nums.length) * 100) / 100,
      min: Math.min(...nums),
      max: Math.max(...nums),
    };
  }

  const groups: Record<string, number> = {};
  if (input.groupByColumn) {
    for (const r of input.rows) {
      const key = String(r[input.groupByColumn] ?? "(blank)");
      groups[key] = (groups[key] ?? 0) + 1;
    }
  }

  return { rowCount, columns: allCols, columnStats, groups };
}
