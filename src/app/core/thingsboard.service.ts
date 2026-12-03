import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { EMPTY, Observable, expand, map, reduce } from 'rxjs';
import { TbDevice, TelemetryMap } from './models';

@Injectable({ providedIn: 'root' })
export class ThingsboardService {
  constructor(private readonly http: HttpClient) {}

  getDevices(pageSize = 100, page = 0): Observable<{ data: TbDevice[]; totalPages: number; totalElements: number }> {
    const params = new HttpParams()
      .set('pageSize', pageSize)
      .set('page', page)
      .set('sortProperty', 'name')
      .set('sortOrder', 'ASC');
    return this.http.get<{ data: TbDevice[]; totalPages: number; totalElements: number }>(
      '/api/tenant/devices', { params }
    );
  }

  getAllDevices(pageSize = 100): Observable<TbDevice[]> {
    return this.getDevices(pageSize).pipe(
      expand((response, page) =>
        page + 1 < response.totalPages ? this.getDevices(pageSize, page + 1) : EMPTY
      ),
      map(response => response.data),
      reduce((devices, page) => devices.concat(page), [] as TbDevice[])
    );
  }

  getLatestTelemetry(deviceId: string, keys: string[]): Observable<TelemetryMap> {
    const params = new HttpParams().set('keys', keys.join(','));
    return this.http.get<TelemetryMap>(
      `/api/plugins/telemetry/DEVICE/${encodeURIComponent(deviceId)}/values/timeseries`,
      { params }
    );
  }
}
