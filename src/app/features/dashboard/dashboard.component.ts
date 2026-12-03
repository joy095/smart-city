import { AfterViewInit, Component, OnDestroy, OnInit, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Subscription, timer } from 'rxjs';
import * as L from 'leaflet';
import { AuthService } from '../../core/auth.service';
import { ThingsboardService } from '../../core/thingsboard.service';
import { GpsPoint, Metric, TbDevice, TelemetryMap } from '../../core/models';

const TELEMETRY_KEYS = [
  'weather_temperature', 'weather_humidity', 'feels_like', 'rainfall_mm',
  'wind_speed_kmh', 'weather_code', 'cloud_cover',
  'pm25', 'pm2_5', 'pm10', 'no2', 'so2', 'o3', 'co',
  'gps_latitude', 'gps_longitude', 'gps_accuracy_m', 'gps_speed_kmh',
  'gps_heading', 'gps_battery_level', 'gps_device_id',
  'earthquake_magnitude', 'earthquake_depth_km', 'earthquake_place',
  'earthquake_distance_km'
];

type DashboardView = 'overview' | 'map' | 'environment' | 'devices';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [DatePipe, DecimalPipe, RouterLink, RouterLinkActive],
  template: `
    <div class="app-shell">
      <aside class="sidebar">
        <a class="brand" routerLink="/" aria-label="Bengaluru Smart City home">
          <span class="brand-icon">B</span><span><b>civic<span>pulse</span></b><small>BENGALURU SMART CITY</small></span>
        </a>
        <div class="nav-label">WORKSPACE</div>
        <a class="nav-item" routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }"><span>◫</span> Overview</a>
        <a class="nav-item" routerLink="/map" routerLinkActive="active"><span>⌖</span> Live map</a>
        <a class="nav-item" routerLink="/environment" routerLinkActive="active"><span>◉</span> Environment</a>
        <a class="nav-item" routerLink="/devices" routerLinkActive="active"><span>▦</span> Devices</a>
        <div class="sidebar-bottom">
          <div class="connection"><span class="live-dot"></span><div><b>ThingsBoard</b><small>Connected session</small></div></div>
          <button class="logout-button" (click)="logout()">↗ Sign out</button>
        </div>
      </aside>

      <main class="main-content" id="overview">
        <header class="topbar">
          <div><p class="eyebrow">CITY OPERATIONS / {{ view().toUpperCase() }}</p><h1>{{ pageTitle }}<span>.</span></h1></div>
          <div class="top-actions"><span class="updated"><i></i> {{ lastUpdated() ? (lastUpdated() | date:'shortTime') : 'Waiting for data' }}</span><button class="icon-button" (click)="refresh()" aria-label="Refresh data">↻</button><div class="avatar">OP</div></div>
        </header>

        @if (error()) { <div class="notice error-notice">{{ error() }}</div> }
        @if (view() === 'overview') {
          <section class="welcome-strip">
            <div><span class="live-pill"><i></i> LIVE MONITORING</span><h2>Your city at a glance</h2><p>Real-time environmental and connected-device telemetry from your ThingsBoard instance.</p></div>
            <div class="strip-date"><span>LOCAL TIME</span><b>{{ now | date:'EEEE, d MMMM yyyy' }}</b><small>{{ now | date:'h:mm a' }} IST</small></div>
          </section>

          <section class="section-heading"><div><p class="eyebrow">CITY SNAPSHOT</p><h2>Key indicators</h2></div><span class="subtle">Latest reported values</span></section>
          <section class="metric-grid">
            @for (metric of metrics(); track metric.label) {
              <article class="metric-card">
                <div class="metric-top"><span>{{ metric.label }}</span><span class="metric-icon" [class]="'metric-icon '+metric.tone">{{ iconFor(metric.label) }}</span></div>
                <div class="metric-value">{{ metric.value }}<small>{{ metric.unit }}</small></div>
                <p>{{ metric.detail }}</p>
              </article>
            }
          </section>
        }

        @if (view() === 'overview' || view() === 'map' || view() === 'environment') {
          <section class="content-grid" [class.single-panel]="view() !== 'overview'">
            @if (view() === 'overview' || view() === 'map') {
              <article class="panel map-panel">
                <div class="panel-heading"><div><p class="eyebrow">GEOLOCATION</p><h2>Live device map</h2></div><span class="count-chip">{{ gpsPoints().length }} locations</span></div>
                <div id="city-map" class="map"></div>
                <div class="map-legend"><span><i class="legend-dot"></i> Reporting GPS device</span><span>Map data © OpenStreetMap</span></div>
              </article>
            }
            @if (view() === 'overview' || view() === 'environment') {
              <article class="panel environment-panel">
                <div class="panel-heading"><div><p class="eyebrow">ENVIRONMENT</p><h2>Latest conditions</h2></div><span class="status-tag">TELEMETRY</span></div>
                <div class="environment-row"><span class="env-symbol sun">☼</span><div><b>{{ value('weather_temperature') }}{{ has('weather_temperature') ? '°C' : '' }}</b><small>Air temperature</small></div></div>
                <div class="environment-row"><span class="env-symbol blue">≋</span><div><b>{{ value('weather_humidity') }}{{ has('weather_humidity') ? '%' : '' }}</b><small>Humidity</small></div></div>
                <div class="environment-row"><span class="env-symbol green">◌</span><div><b>{{ pollutant('pm25', 'pm2_5') }}{{ has('pm25') || has('pm2_5') ? ' µg/m³' : '' }}</b><small>PM2.5 concentration</small></div></div>
                <div class="environment-row"><span class="env-symbol purple">◍</span><div><b>{{ value('pm10') }}{{ has('pm10') ? ' µg/m³' : '' }}</b><small>PM10 concentration</small></div></div>
                <p class="data-footnote">Values appear when the collector publishes matching telemetry keys.</p>
              </article>
            }
          </section>
        }

        @if (view() === 'overview' || view() === 'devices') {
          <section class="panel devices-panel">
            <div class="panel-heading"><div><p class="eyebrow">CONNECTED INFRASTRUCTURE</p><h2>Devices</h2></div><span class="count-chip">{{ devices().length }} total</span></div>
            @if (devices().length) {
              <div class="table-wrap"><table><thead><tr><th>DEVICE</th><th>TYPE</th><th>STATUS</th><th>LAST UPDATE</th></tr></thead>
                <tbody>@for (device of devices(); track device.id.id) {
                  <tr><td><span class="device-avatar">▣</span><b>{{ device.name }}</b></td><td>{{ device.type || 'Device' }}</td><td><span class="status-online"><i></i> Available</span></td><td>{{ deviceTimes()[device.id.id] ? (deviceTimes()[device.id.id] | date:'medium') : '—' }}</td></tr>
                }</tbody>
              </table></div>
            } @else {
              <div class="empty-state"><span>▦</span><b>No devices found</b><p>Add devices in ThingsBoard and publish telemetry to see them here.</p></div>
            }
          </section>
        }
        <footer> civicpulse <span>·</span> Data supplied by ThingsBoard <span>·</span> Bengaluru, India</footer>
      </main>
    </div>
  `
})
export class DashboardComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly devices = signal<TbDevice[]>([]);
  readonly telemetry = signal<Record<string, TelemetryMap>>({});
  readonly metrics = signal<Metric[]>([]);
  readonly gpsPoints = signal<GpsPoint[]>([]);
  readonly deviceTimes = signal<Record<string, number>>({});
  readonly lastUpdated = signal<number | null>(null);
  readonly error = signal('');
  readonly view = signal<DashboardView>('overview');
  readonly now = new Date();
  private pollSub?: Subscription;
  private map?: L.Map;
  private markers = new Map<string, L.Marker>();
  private mapHasAutoCentered = false;
  private loading = false;

  constructor(
    private readonly tb: ThingsboardService,
    private readonly auth: AuthService,
    private readonly router: Router,
    private readonly route: ActivatedRoute
  ) {}

  ngOnInit(): void {
    const routeView = this.route.snapshot.data['view'];
    if (routeView === 'map' || routeView === 'environment' || routeView === 'devices') {
      this.view.set(routeView);
    }
    this.load();
    this.pollSub = timer(30_000, 30_000).subscribe(() => this.load());
  }

  ngAfterViewInit(): void {
    if (this.view() === 'overview' || this.view() === 'map') {
      this.initMap();
      this.updateMap(this.extractGps(this.devices()));
    }
  }

  ngOnDestroy(): void {
    this.pollSub?.unsubscribe();
    this.map?.remove();
  }

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }

  refresh(): void { this.load(); }

  get pageTitle(): string {
    if (this.view() === 'overview') return 'Good day, operator';
    if (this.view() === 'map') return 'Live device map';
    if (this.view() === 'environment') return 'Environment';
    return 'Devices';
  }

  iconFor(label: string): string {
    if (label.includes('Temperature')) return '☼';
    if (label.includes('Air quality')) return '◌';
    if (label.includes('Devices')) return '▦';
    return '⌖';
  }

  has(key: string): boolean { return this.latest(key) !== undefined; }

  value(key: string): string {
    const raw = this.latest(key);
    return raw === undefined || raw === null || raw === '' ? '—' : String(raw);
  }

  pollutant(...keys: string[]): string {
    for (const key of keys) if (this.has(key)) return this.value(key);
    return '—';
  }

  private latest(key: string): string | number | boolean | undefined {
    const all = Object.values(this.telemetry());
    let newest: { ts: number; value: string | number | boolean } | undefined;
    for (const deviceData of all) {
      const candidate = deviceData[key]?.[0];
      if (candidate && (!newest || candidate.ts > newest.ts)) newest = candidate;
    }
    return newest?.value;
  }

  private load(): void {
    if (this.loading) return;
    this.loading = true;
    this.error.set('');
    this.tb.getAllDevices().subscribe({
      next: response => {
        const list = response;
        this.devices.set(list);
        if (!list.length) {
          this.telemetry.set({});
          this.deviceTimes.set({});
          this.updateMetrics();
          this.lastUpdated.set(Date.now());
          this.updateMap([]);
          this.loading = false;
          return;
        }
        let failedTelemetryRequests = 0;
        const requests = list.map(device =>
          new Promise<{ device: TbDevice; data: TelemetryMap }>(resolve => {
            this.tb.getLatestTelemetry(device.id.id, TELEMETRY_KEYS).subscribe({
              next: data => resolve({ device, data }),
              error: () => {
                failedTelemetryRequests += 1;
                resolve({ device, data: {} });
              }
            });
          })
        );
        Promise.all(requests).then(results => {
          const all: Record<string, TelemetryMap> = {};
          const times: Record<string, number> = {};
          for (const result of results) {
            all[result.device.id.id] = result.data;
            const stamps = Object.values(result.data).flat().map(item => item.ts);
            if (stamps.length) times[result.device.id.id] = Math.max(...stamps);
          }
          this.telemetry.set(all);
          this.deviceTimes.set(times);
          this.lastUpdated.set(Date.now());
          this.error.set(
            failedTelemetryRequests
              ? `Telemetry could not be loaded for ${failedTelemetryRequests} of ${list.length} devices.`
              : ''
          );
          this.updateMetrics();
          this.updateMap(this.extractGps(results.map(r => r.device)));
          this.loading = false;
        });
      },
      error: () => {
        this.error.set('Could not load ThingsBoard devices. Check your ThingsBoard URL, user permissions and session.');
        this.loading = false;
      }
    });
  }

  private updateMetrics(): void {
    const temperature = this.value('weather_temperature');
    const pm = this.pollutant('pm25', 'pm2_5');
    const gpsCount = this.gpsPoints().length;
    const count = this.devices().length;
    this.metrics.set([
      { label: 'Air temperature', value: temperature, unit: this.has('weather_temperature') ? '°C' : '', detail: this.has('weather_temperature') ? 'Latest weather reading' : 'Waiting for weather telemetry', tone: 'orange' },
      { label: 'Air quality · PM2.5', value: pm, unit: this.has('pm25') || this.has('pm2_5') ? 'µg/m³' : '', detail: 'Latest particulate reading', tone: 'green' },
      { label: 'Connected devices', value: String(count), detail: 'Registered in ThingsBoard', tone: 'blue' },
      { label: 'GPS locations', value: String(gpsCount), detail: 'Devices with valid coordinates', tone: 'purple' }
    ]);
  }

  private extractGps(devices: TbDevice[]): GpsPoint[] {
    const points: GpsPoint[] = [];
    for (const device of devices) {
      const data = this.telemetry()[device.id.id];
      const lat = Number(data?.['gps_latitude']?.[0]?.value);
      const lng = Number(data?.['gps_longitude']?.[0]?.value);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        points.push({
          deviceId: device.id.id,
          name: device.name,
          lat, lng,
          speed: Number(data?.['gps_speed_kmh']?.[0]?.value) || undefined,
          accuracy: Number(data?.['gps_accuracy_m']?.[0]?.value) || undefined,
          updatedAt: data?.['gps_latitude']?.[0]?.ts ?? Date.now()
        });
      }
    }
    return points;
  }

  private initMap(): void {
    this.map = L.map('city-map', { zoomControl: true }).setView([12.9716, 77.5946], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(this.map);
    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  private updateMap(points: GpsPoint[]): void {
    if (!this.map) return;
    const activeDeviceIds = new Set<string>();
    for (const point of points) {
      activeDeviceIds.add(point.deviceId);
      const popup = `<strong>${this.escapeHtml(point.name)}</strong><br>Lat: ${point.lat.toFixed(5)}<br>Lng: ${point.lng.toFixed(5)}${point.speed ? `<br>Speed: ${point.speed} km/h` : ''}`;
      const existing = this.markers.get(point.deviceId);
      if (existing) {
        const position = existing.getLatLng();
        if (position.lat !== point.lat || position.lng !== point.lng) {
          existing.setLatLng([point.lat, point.lng]);
        }
        if (existing.getPopup()?.getContent() !== popup) {
          existing.setPopupContent(popup);
        }
      } else {
        this.markers.set(
          point.deviceId,
          L.marker([point.lat, point.lng]).addTo(this.map).bindPopup(popup)
        );
      }
    }
    for (const [deviceId, marker] of this.markers) {
      if (!activeDeviceIds.has(deviceId)) {
        marker.remove();
        this.markers.delete(deviceId);
      }
    }
    if (!this.mapHasAutoCentered && points.length === 1) {
      this.map.setView([points[0].lat, points[0].lng], 14);
      this.mapHasAutoCentered = true;
    } else if (!this.mapHasAutoCentered && points.length > 1) {
      this.map.fitBounds(L.latLngBounds(points.map(point => [point.lat, point.lng])), { padding: [30, 30], maxZoom: 14 });
      this.mapHasAutoCentered = true;
    }
    this.gpsPoints.set(points);
    this.updateMetrics();
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
  }
}
