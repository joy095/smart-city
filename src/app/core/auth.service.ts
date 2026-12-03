import { Injectable, computed, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';

interface LoginResponse {
  token: string;
  refreshToken?: string;
}

const TOKEN_KEY = 'tb_access_token';
const REFRESH_KEY = 'tb_refresh_token';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly tokenState = signal<string | null>(sessionStorage.getItem(TOKEN_KEY));
  readonly isAuthenticated = computed(() => Boolean(this.tokenState()));

  constructor(private readonly http: HttpClient) {}

  get token(): string | null {
    return this.tokenState();
  }

  login(username: string, password: string): Observable<LoginResponse> {
    return this.http.post<LoginResponse>('/api/auth/login', { username, password }).pipe(
      tap(response => {
        if (!response.token) throw new Error('ThingsBoard did not return an access token.');
        sessionStorage.setItem(TOKEN_KEY, response.token);
        if (response.refreshToken) sessionStorage.setItem(REFRESH_KEY, response.refreshToken);
        this.tokenState.set(response.token);
      })
    );
  }

  logout(): void {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    this.tokenState.set(null);
  }
}
