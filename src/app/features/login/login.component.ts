import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule],
  template: `
    <main class="login-page">
      <section class="login-card">
        <div class="brand-mark">B</div>
        <p class="eyebrow">BENGALURU · SMART CITY</p>
        <h1>City operations,<br><span>in one view.</span></h1>
        <p class="muted intro">Sign in with your ThingsBoard user account to monitor city telemetry.</p>

        <form (ngSubmit)="submit()">
          <label for="username">Email / username</label>
          <input id="username" name="username" type="text" [(ngModel)]="username" autocomplete="username" required>
          <label for="password">Password</label>
          <input id="password" name="password" type="password" [(ngModel)]="password" autocomplete="current-password" required>
          @if (error()) { <p class="error">{{ error() }}</p> }
          <button class="primary-button" type="submit" [disabled]="loading()">
            {{ loading() ? 'Signing in…' : 'Sign in' }}
          </button>
        </form>
        <p class="login-foot">Powered by ThingsBoard</p>
      </section>
      <aside class="login-art">
        <div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div>
        <div class="art-copy"><span class="live-dot"></span> CITY DATA PLATFORM <h2>Understand the city.<br>Act in real time.</h2><p>Weather · Air quality · Mobility · Connected devices</p></div>
      </aside>
    </main>
  `
})
export class LoginComponent {
  username = '';
  password = '';
  readonly loading = signal(false);
  readonly error = signal('');

  constructor(private readonly auth: AuthService, private readonly router: Router) {}

  submit(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    this.auth.login(this.username.trim(), this.password).subscribe({
      next: () => this.router.navigateByUrl('/'),
      error: (err: unknown) => {
        this.loading.set(false);
        const message = err instanceof Error ? err.message : 'Unable to sign in. Check your credentials and ThingsBoard connection.';
        this.error.set(message);
      }
    });
  }
}
