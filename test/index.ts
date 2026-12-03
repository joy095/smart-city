import 'dotenv/config';
import mqtt from 'mqtt';

// ============================================================
// CONFIGURATION
// ============================================================

const required = ['TB_MQTT_HOST', 'TB_DEVICE_TOKEN'];

for (const key of required) {
  if (!process.env[key]) {
    throw new Error(`Missing environment variable: ${key}`);
  }
}

const config = {
  mqttHost: process.env.TB_MQTT_HOST!,
  mqttPort: Number(process.env.TB_MQTT_PORT ?? 1883),
  deviceToken: process.env.TB_DEVICE_TOKEN!,

  latitude: Number(process.env.LATITUDE ?? 12.9716),
  longitude: Number(process.env.LONGITUDE ?? 77.5946),

  weatherInterval: Number(process.env.WEATHER_INTERVAL_MS ?? 300000),
  airInterval: Number(process.env.AIR_INTERVAL_MS ?? 600000),
  earthquakeInterval: Number(process.env.EARTHQUAKE_INTERVAL_MS ?? 60000),

  openAqApiKey: process.env.OPENAQ_API_KEY ?? '',
  openAqRadius: Math.min(25000, Math.max(1000, Number(process.env.OPENAQ_RADIUS_METERS ?? 25000))),

  gpsPort: Number(process.env.GPS_SERVER_PORT ?? 3001),
  gpsToken: process.env.GPS_INGEST_TOKEN ?? '',
};

// ============================================================
// TYPES
// ============================================================

type JsonObject = Record<string, any>;

type GpsReading = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  altitude?: number;
  speed?: number;
  heading?: number;
  device_id?: string;
  recorded_at?: string | number;
  battery_level?: number;
};

// ============================================================
// MQTT CONNECTION
// ============================================================

const mqttUrl = `mqtt://${config.mqttHost}:${config.mqttPort}`;

const client = mqtt.connect(mqttUrl, {
  username: config.deviceToken,
  reconnectPeriod: 5000,
  connectTimeout: 10000,
  clean: true,
});

let connected = false;

client.on('connect', () => {
  connected = true;
  console.log('Connected to ThingsBoard MQTT');

  // Run collectors after MQTT is connected.
  void updateWeather();
  void updateAirQuality();
  void updateEarthquakes();
});

client.on('reconnect', () => {
  console.log('Reconnecting to ThingsBoard MQTT...');
});

client.on('close', () => {
  connected = false;
  console.warn('ThingsBoard MQTT disconnected');
});

client.on('offline', () => {
  connected = false;
  console.warn('ThingsBoard MQTT offline');
});

client.on('error', (error) => {
  console.error('MQTT error:', error.message);
});

// ============================================================
// HELPERS
// ============================================================

async function fetchJSON(url: string, headers: Record<string, string> = {}): Promise<any> {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}: ${url} ${body.slice(0, 200)}`);
  }

  return response.json();
}

function publish(data: Record<string, unknown>, timestamp = Date.now()): void {
  if (!connected) {
    console.warn('MQTT disconnected; skipping publish');
    return;
  }

  const payload = JSON.stringify({
    ts: timestamp,
    values: data,
  });

  client.publish('v1/devices/me/telemetry', payload, { qos: 1 }, (error) => {
    if (error) {
      console.error('MQTT publish failed:', error.message);
    } else {
      console.log('Published telemetry:', data);
    }
  });
}

function validCoordinate(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (value: number) => (value * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;

  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function toTimestamp(value: string | number | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Treat values below 10 billion as seconds.
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return Date.now();
}

// ============================================================
// 1. WEATHER - OPEN METEO
// Free API, no API key required.
// ============================================================

async function updateWeather(): Promise<void> {
  try {
    const url = new URL('https://api.open-meteo.com/v1/forecast');

    url.search = new URLSearchParams({
      latitude: String(config.latitude),
      longitude: String(config.longitude),
      current: [
        'temperature_2m',
        'relative_humidity_2m',
        'apparent_temperature',
        'precipitation',
        'wind_speed_10m',
        'wind_direction_10m',
        'weather_code',
        'cloud_cover',
      ].join(','),
      timezone: 'Asia/Kolkata',
    }).toString();

    const result = await fetchJSON(url.toString());
    const current = result.current;

    if (!current) {
      throw new Error('Open-Meteo returned no current data');
    }

    publish(
      {
        weather_temperature: current.temperature_2m,
        weather_humidity: current.relative_humidity_2m,
        feels_like: current.apparent_temperature,
        rainfall_mm: current.precipitation,
        wind_speed_kmh: current.wind_speed_10m,
        wind_direction: current.wind_direction_10m,
        weather_code: current.weather_code,
        cloud_cover: current.cloud_cover,

        weather_source: 'Open-Meteo',
        weather_latitude: config.latitude,
        weather_longitude: config.longitude,
      },
      toTimestamp(current.time),
    );

    console.log('Weather updated:', current.time);
  } catch (error) {
    console.error('Weather error:', error);
  }
}

// ============================================================
// 2. AIR QUALITY - OPENAQ V3
// Requires OPENAQ_API_KEY.
// Finds a nearby monitoring station and reads its latest data.
// ============================================================

async function updateAirQuality(): Promise<void> {
  if (!config.openAqApiKey) {
    console.warn('OPENAQ_API_KEY not configured; skipping air quality');
    return;
  }

  try {
    const locationsUrl = new URL('https://api.openaq.org/v3/locations');

    locationsUrl.search = new URLSearchParams({
      coordinates: `${config.latitude},${config.longitude}`,
      radius: String(config.openAqRadius),
      limit: '100',
      page: '1',
    }).toString();

    const locationsResponse = await fetchJSON(locationsUrl.toString(), {
      'X-API-Key': config.openAqApiKey,
    });

    const locations = locationsResponse.results ?? [];

    if (locations.length === 0) {
      console.warn('OpenAQ: no monitoring stations found nearby');
      return;
    }

    // Choose the closest location with coordinates.
    const candidates = locations
      .filter(
        (location: JsonObject) =>
          location.id &&
          location.coordinates?.latitude != null &&
          location.coordinates?.longitude != null,
      )
      .map((location: JsonObject) => ({
        location,
        distance: haversineKm(
          config.latitude,
          config.longitude,
          Number(location.coordinates.latitude),
          Number(location.coordinates.longitude),
        ),
      }))
      .sort((a: any, b: any) => a.distance - b.distance);

    const nearest = candidates[0]?.location;

    if (!nearest) {
      console.warn('OpenAQ: no usable station coordinates found');
      return;
    }

    const latestUrl = `https://api.openaq.org/v3/locations/${nearest.id}/latest`;

    const latestResponse = await fetchJSON(latestUrl, {
      'X-API-Key': config.openAqApiKey,
    });

    const measurements = latestResponse.results ?? [];

    if (measurements.length === 0) {
      console.warn('OpenAQ: station has no latest measurements');
      return;
    }

    const telemetry: Record<string, unknown> = {
      air_station_id: nearest.id,
      air_station_name: nearest.name ?? 'Unknown station',
      air_station_distance_km: Number(
        haversineKm(
          config.latitude,
          config.longitude,
          Number(nearest.coordinates.latitude),
          Number(nearest.coordinates.longitude),
        ).toFixed(2),
      ),
      air_station_latitude: nearest.coordinates.latitude,
      air_station_longitude: nearest.coordinates.longitude,
      air_quality_source: 'OpenAQ',
    };

    let latestTimestamp = 0;

    const parameterKeys: Record<string, string> = {
      pm25: 'openaq_pm25',
      'pm2.5': 'openaq_pm25',
      pm10: 'openaq_pm10',
      no2: 'openaq_no2',
      so2: 'openaq_so2',
      o3: 'openaq_o3',
      co: 'openaq_co',
    };

    for (const measurement of measurements) {
      const parameter = String(
        measurement.parameter?.name ?? measurement.parameter ?? '',
      ).toLowerCase();

      const key = parameterKeys[parameter];

      if (!key || typeof measurement.value !== 'number') {
        continue;
      }

      telemetry[key] = measurement.value;

      if (measurement.parameter?.units) {
        telemetry[`${key}_unit`] = measurement.parameter.units;
      }

      const measurementTime = toTimestamp(measurement.datetime?.utc ?? measurement.datetime?.local);

      latestTimestamp = Math.max(latestTimestamp, measurementTime);
    }

    if (
      !Object.keys(telemetry).some(
        (key) =>
          key.startsWith('openaq_pm') ||
          key.startsWith('openaq_no') ||
          key.startsWith('openaq_so') ||
          key.startsWith('openaq_o3') ||
          key.startsWith('openaq_co'),
      )
    ) {
      console.warn('OpenAQ: no supported pollutant values at this station');
      return;
    }

    publish(telemetry, latestTimestamp || Date.now());

    console.log('Air quality updated:', nearest.name);
  } catch (error) {
    console.error('OpenAQ error:', error);
  }
}

// ============================================================
// 3. EARTHQUAKES - USGS
// Free worldwide earthquake feed, no API key.
// Reports the latest event within the configured radius.
// ============================================================

async function updateEarthquakes(): Promise<void> {
  try {
    const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';

    const result = await fetchJSON(url);

    const events = (result.features ?? [])
      .filter((event: JsonObject) => {
        const coordinates = event.geometry?.coordinates;

        if (!Array.isArray(coordinates) || coordinates.length < 2) {
          return false;
        }

        const [lon, lat] = coordinates;

        return (
          validCoordinate(Number(lat), Number(lon)) &&
          haversineKm(config.latitude, config.longitude, Number(lat), Number(lon)) <= 500
        );
      })
      .sort(
        (a: JsonObject, b: JsonObject) =>
          Number(b.properties?.time ?? 0) - Number(a.properties?.time ?? 0),
      );

    const latest = events[0];

    if (!latest) {
      console.log('No earthquake events within 500 km today');
      return;
    }

    const [lon, lat, depth] = latest.geometry.coordinates;
    const properties = latest.properties;

    publish(
      {
        earthquake_magnitude: properties.mag,
        earthquake_depth_km: depth,
        earthquake_latitude: lat,
        earthquake_longitude: lon,
        earthquake_distance_km: Number(
          haversineKm(config.latitude, config.longitude, lat, lon).toFixed(2),
        ),
        earthquake_place: properties.place,
        earthquake_event_id: latest.id,
        earthquake_source: 'USGS',
      },
      Number(properties.time),
    );

    console.log('Latest nearby earthquake:', properties.place);
  } catch (error) {
    console.error('Earthquake error:', error);
  }
}

// ============================================================
// 4. REAL GPS INGESTION
// Phone/vehicle sends POST /gps.
// No fake GPS data is generated.
// ============================================================

function authorized(request: Request): boolean {
  if (!config.gpsToken) {
    return false;
  }

  return request.headers.get('authorization') === `Bearer ${config.gpsToken}`;
}

function validateGps(data: GpsReading): string | null {
  if (
    !Number.isFinite(data.latitude) ||
    !Number.isFinite(data.longitude) ||
    !validCoordinate(data.latitude, data.longitude)
  ) {
    return 'Invalid latitude or longitude';
  }

  if (data.accuracy !== undefined && (!Number.isFinite(data.accuracy) || data.accuracy < 0)) {
    return 'Invalid GPS accuracy';
  }

  if (data.speed !== undefined && (!Number.isFinite(data.speed) || data.speed < 0)) {
    return 'Invalid speed';
  }

  if (
    data.heading !== undefined &&
    (!Number.isFinite(data.heading) || data.heading < 0 || data.heading > 360)
  ) {
    return 'Invalid heading';
  }

  return null;
}

function handleGps(data: GpsReading): void {
  const error = validateGps(data);

  if (error) {
    throw new Error(error);
  }

  const telemetry: Record<string, unknown> = {
    gps_latitude: data.latitude,
    gps_longitude: data.longitude,
    gps_source: 'real_device',
  };

  if (data.accuracy !== undefined) {
    telemetry.gps_accuracy_m = data.accuracy;
  }

  if (data.altitude !== undefined) {
    telemetry.gps_altitude_m = data.altitude;
  }

  if (data.speed !== undefined) {
    // Browser/device speed is commonly in metres per second.
    telemetry.gps_speed_kmh = data.speed * 3.6;
  }

  if (data.heading !== undefined) {
    telemetry.gps_heading = data.heading;
  }

  if (data.device_id) {
    telemetry.gps_device_id = data.device_id;
  }

  if (data.battery_level !== undefined) {
    telemetry.gps_battery_level = data.battery_level;
  }

  publish(telemetry, toTimestamp(data.recorded_at));
}

// ============================================================
// HTTP SERVER
// POST /gps
// GET  /health
// ============================================================

const server = Bun.serve({
  port: config.gpsPort,

  async fetch(request) {
    const url = new URL(request.url);

    // Basic CORS support for a separately hosted frontend.
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        },
      });
    }

    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json',
    };

    if (url.pathname === '/health' && request.method === 'GET') {
      return Response.json(
        {
          status: 'ok',
          mqtt_connected: connected,
          gps_endpoint: '/gps',
          time: new Date().toISOString(),
        },
        { headers: corsHeaders },
      );
    }

    if (url.pathname === '/gps' && request.method === 'POST') {
      if (!authorized(request)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
      }

      if (!connected) {
        return Response.json(
          { error: 'ThingsBoard MQTT is disconnected' },
          { status: 503, headers: corsHeaders },
        );
      }

      try {
        const data = (await request.json()) as GpsReading;
        handleGps(data);

        return Response.json(
          { success: true, message: 'GPS telemetry accepted' },
          { headers: corsHeaders },
        );
      } catch (error) {
        return Response.json(
          {
            error: error instanceof Error ? error.message : 'Invalid GPS request',
          },
          { status: 400, headers: corsHeaders },
        );
      }
    }

    return Response.json({ error: 'Not found' }, { status: 404, headers: corsHeaders });
  },
});

console.log(`GPS HTTP server listening on http://localhost:${server.port}`);

// ============================================================
// SCHEDULED COLLECTORS
// ============================================================

setInterval(() => {
  void updateWeather();
}, config.weatherInterval);

setInterval(() => {
  void updateAirQuality();
}, config.airInterval);

setInterval(() => {
  void updateEarthquakes();
}, config.earthquakeInterval);

console.log('Bengaluru Smart City collector starting...');
console.log('Weather interval:', config.weatherInterval);
console.log('Air quality interval:', config.airInterval);
console.log('Earthquake interval:', config.earthquakeInterval);

// ============================================================
// GRACEFUL SHUTDOWN
// ============================================================

function shutdown() {
  console.log('Shutting down collector...');

  server.stop();
  client.end(false, {}, () => {
    console.log('MQTT connection closed');
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 5000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
