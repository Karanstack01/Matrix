import type { AuthContext } from "../../database/client";
import { fetchWithResilience } from "../../model-gateway/routing/resilience";
import { resolveMapsConfig } from "../integrations/config";

export interface GeocodeResult {
  query: string;
  provider: string;
  configured: boolean;
  matches: Array<{
    displayName: string;
    lat: number;
    lon: number;
  }>;
  disclosure?: string;
}

export async function geocodeLocation(
  locationQuery: string,
  userPermitted: boolean,
  ctx?: AuthContext,
): Promise<GeocodeResult> {
  if (!userPermitted && !locationQuery.trim()) {
    return {
      query: locationQuery,
      provider: "none",
      configured: false,
      matches: [],
      disclosure:
        "Browser location permission was not granted and no manual city/area was provided. Enable Location Permission or enter a city manually.",
    };
  }

  const cfg = await resolveMapsConfig(ctx);

  if (cfg.provider === "google" && cfg.apiKey) {
    const res = await fetchWithResilience(
      `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(locationQuery)}&key=${encodeURIComponent(cfg.apiKey)}`,
      { method: "GET" },
      "maps_google",
      { maxRetries: 1, timeoutMs: 10000 },
    );
    const data = (await res.json()) as {
      results?: Array<{
        formatted_address: string;
        geometry: { location: { lat: number; lng: number } };
      }>;
    };
    return {
      query: locationQuery,
      provider: "google",
      configured: true,
      matches: (data.results ?? []).slice(0, 3).map((r) => ({
        displayName: r.formatted_address,
        lat: r.geometry.location.lat,
        lon: r.geometry.location.lng,
      })),
    };
  }

  if (cfg.provider === "mapbox" && cfg.apiKey) {
    const res = await fetchWithResilience(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(locationQuery)}.json?limit=3&access_token=${encodeURIComponent(cfg.apiKey)}`,
      { method: "GET" },
      "maps_mapbox",
      { maxRetries: 1, timeoutMs: 10000 },
    );
    const data = (await res.json()) as {
      features?: Array<{
        place_name: string;
        center: [number, number];
      }>;
    };
    return {
      query: locationQuery,
      provider: "mapbox",
      configured: true,
      matches: (data.features ?? []).slice(0, 3).map((f) => ({
        displayName: f.place_name,
        lon: f.center[0],
        lat: f.center[1],
      })),
    };
  }

  // OpenStreetMap Nominatim (respectful User-Agent)
  const res = await fetchWithResilience(
    `https://nominatim.openstreetmap.org/search?format=json&limit=3&q=${encodeURIComponent(locationQuery)}`,
    {
      method: "GET",
      headers: {
        "User-Agent": "MATRIX-AI-OS/1.0 (contact@matrix.local)",
        Accept: "application/json",
      },
    },
    "maps_nominatim",
    { maxRetries: 1, timeoutMs: 10000 },
  );

  const data = (await res.json()) as Array<{
    display_name: string;
    lat: string;
    lon: string;
  }>;

  return {
    query: locationQuery,
    provider: "nominatim",
    configured: true,
    matches: data.map((d) => ({
      displayName: d.display_name,
      lat: Number(d.lat),
      lon: Number(d.lon),
    })),
  };
}

const WEATHER_CODE_LABELS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  51: "Light drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  80: "Rain showers",
  95: "Thunderstorm",
};

export async function getCurrentWeather(
  cityOrQuery: string,
  ctx?: AuthContext,
  permittedCoords?: { lat: number; lon: number; label?: string },
) {
  let lat: number;
  let lon: number;
  let displayLocation: string;

  if (permittedCoords && !cityOrQuery.trim()) {
    lat = permittedCoords.lat;
    lon = permittedCoords.lon;
    displayLocation = permittedCoords.label || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  } else {
    const geo = await geocodeLocation(cityOrQuery, true, ctx);
    const first = geo.matches[0];
    if (!first) {
      return {
        found: false,
        location: cityOrQuery,
        disclosure: `Could not resolve geographic coordinates for "${cityOrQuery}".`,
      };
    }
    lat = first.lat;
    lon = first.lon;
    displayLocation = first.displayName;
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`;
  const res = await fetchWithResilience(
    url,
    { method: "GET" },
    "weather_open_meteo",
    { maxRetries: 1, timeoutMs: 10000 },
  );

  const data = (await res.json()) as {
    timezone?: string;
    current_units?: { temperature_2m?: string; wind_speed_10m?: string };
    current?: {
      time?: string;
      temperature_2m?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
    };
  };

  return {
    found: true,
    location: displayLocation,
    latitude: lat,
    longitude: lon,
    observationTime: data.current?.time,
    timezone: data.timezone,
    temperature: data.current?.temperature_2m,
    temperatureUnit: data.current_units?.temperature_2m ?? "°C",
    humidityPercent: data.current?.relative_humidity_2m,
    windSpeed: data.current?.wind_speed_10m,
    windUnit: data.current_units?.wind_speed_10m ?? "km/h",
    conditions:
      WEATHER_CODE_LABELS[data.current?.weather_code ?? -1] ??
      `WMO code ${data.current?.weather_code ?? "unknown"}`,
    provider: "Open-Meteo",
  };
}
