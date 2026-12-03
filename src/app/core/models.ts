export interface TbDevice {
  id: { id: string; entityType: string };
  name: string;
  type?: string;
  label?: string;
  customerId?: { id: string; entityType: string };
  createdTime?: number;
}

export interface TbTelemetry {
  ts: number;
  value: string | number | boolean;
}

export type TelemetryMap = Record<string, TbTelemetry[]>;

export interface Metric {
  label: string;
  value: string;
  unit?: string;
  detail: string;
  tone: 'blue' | 'green' | 'orange' | 'purple';
}

export interface GpsPoint {
  deviceId: string;
  name: string;
  lat: number;
  lng: number;
  speed?: number;
  accuracy?: number;
  updatedAt: number;
}
