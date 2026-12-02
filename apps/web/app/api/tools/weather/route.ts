import { NextResponse } from "next/server";
import { requireApiAuth, withApiHandler } from "@matrix/api/handlers";
import { authorizeAndExecuteTool } from "@matrix/tools/permissions/gateway";
import { getRegisteredTool } from "@matrix/tools/registry/registry";

export const GET = withApiHandler(async (req, { requestId }) => {
  const auth = await requireApiAuth(req);
  const city = req.nextUrl.searchParams.get("city") || "";
  const latRaw = req.nextUrl.searchParams.get("lat");
  const lonRaw = req.nextUrl.searchParams.get("lon");
  const mode = req.nextUrl.searchParams.get("mode") || "weather";

  const lat = latRaw !== null ? Number(latRaw) : undefined;
  const lon = lonRaw !== null ? Number(lonRaw) : undefined;
  const permitted =
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon);

  if (mode === "geocode") {
    const geoTool = getRegisteredTool("location_geocode")!;
    const gw = await authorizeAndExecuteTool(
      geoTool,
      { locationQuery: city },
      {
        auth,
        requestId,
        userLocation: permitted ? { lat, lon, city, permitted: true } : { permitted: false },
      },
    );
    return NextResponse.json(gw);
  }

  const weatherTool = getRegisteredTool("weather_current")!;
  const gw = await authorizeAndExecuteTool(
    weatherTool,
    { city },
    {
      auth,
      requestId,
      userLocation: permitted ? { lat, lon, city, permitted: true } : { permitted: false },
    },
  );
  return NextResponse.json(gw);
});
