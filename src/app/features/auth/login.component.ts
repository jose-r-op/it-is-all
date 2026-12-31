import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { SupabaseService } from '../../core/services/supabase.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="min-h-screen bg-dark-deep text-zinc-100 flex items-center justify-center p-4">
      <div class="w-full max-w-md bg-dark-card border border-dark-border rounded-xl p-6 sm:p-7 space-y-6 shadow-2xl">
        <div class="text-center space-y-1.5">
          <a routerLink="/" class="font-gothic text-4xl tracking-wider text-white">
            IT IS ALL<span class="text-[#ff2a4b]">.</span>
          </a>
          <p class="text-[11px] font-mono uppercase tracking-widest text-zinc-400">
            Acceso Administrativo · SuperAdmin y Tiendas
          </p>
        </div>

        <form (ngSubmit)="submit()" class="space-y-4">
          <div>
            <label for="email" class="block text-[11px] font-mono uppercase tracking-wider text-zinc-300 mb-1.5">
              Correo electrónico
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autocomplete="email"
              required
              [(ngModel)]="email"
              class="w-full px-3.5 py-2.5 rounded-lg bg-dark-surface border border-dark-border text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-white/40"
              placeholder="usuario@tutienda.co"
            />
          </div>

          <div>
            <label for="password" class="block text-[11px] font-mono uppercase tracking-wider text-zinc-300 mb-1.5">
              Contraseña
            </label>
            <div class="relative">
              <input
                id="password"
                name="password"
                [type]="showPassword() ? 'text' : 'password'"
                autocomplete="current-password"
                required
                [(ngModel)]="password"
                class="w-full px-3.5 py-2.5 pr-16 rounded-lg bg-dark-surface border border-dark-border text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-white/40"
                placeholder="••••••••"
              />
              <button
                type="button"
                (click)="showPassword.set(!showPassword())"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono uppercase text-zinc-400 hover:text-white"
              >
                {{ showPassword() ? 'Ocultar' : 'Ver' }}
              </button>
            </div>
          </div>

          @if (errorMsg()) {
            <p class="text-xs font-mono text-crimson bg-crimson/10 border border-crimson/30 rounded-lg px-3 py-2" role="alert">
              {{ errorMsg() }}
            </p>
          }

          <button
            type="submit"
            [disabled]="loading()"
            class="w-full py-3 rounded-lg text-xs font-mono font-bold uppercase tracking-widest bg-white text-black hover:bg-zinc-200 disabled:opacity-50 transition"
          >
            {{ loading() ? 'Verificando credenciales...' : 'Iniciar Sesión' }}
          </button>
        </form>

        <div class="border-t border-dark-border pt-4 text-center space-y-2">
          <p class="text-[10px] font-mono text-zinc-500">
            Autenticación segura por rol (SuperAdmin / Admin de Tienda)
          </p>
          <a routerLink="/" class="inline-block text-xs font-mono text-zinc-400 hover:text-white transition">
            ← Volver al catálogo
          </a>
        </div>
      </div>
    </main>
  `
})
export class LoginComponent {
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  email = '';
  password = '';
  readonly showPassword = signal(false);
  readonly loading = signal(false);
  readonly errorMsg = signal<string | null>(null);

  async submit(): Promise<void> {
    const cleanEmail = this.email.trim().toLowerCase();
    if (!cleanEmail || !this.password) {
      this.errorMsg.set('Ingresa tu correo electrónico y contraseña.');
      return;
    }

    this.loading.set(true);
    this.errorMsg.set(null);

    try {
      const { role, error } = await this.supabase.signIn(cleanEmail, this.password);

      if (error) {
        this.errorMsg.set(this.formatAuthError(error));
        return;
      }

      if (role === 'super_admin') {
        await this.router.navigate(['/super-admin']);
        if (!this.router.url.startsWith('/super-admin')) {
          this.errorMsg.set('La sesión inició como super_admin, pero roleGuard redirigió de vuelta. Verifica getUser() en consola.');
        }
      } else if (role === 'store_admin') {
        await this.router.navigate(['/tienda-admin']);
        if (!this.router.url.startsWith('/tienda-admin')) {
          this.errorMsg.set('La sesión inició como store_admin, pero roleGuard redirigió de vuelta.');
        }
      } else {
        this.errorMsg.set(
          `Tu usuario inició sesión, pero app_metadata.role es "${String(role)}" (se requiere "super_admin" o "store_admin").`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de red al conectar con Supabase Auth.';
      this.errorMsg.set(this.formatAuthError(msg));
    } finally {
      this.loading.set(false);
    }
  }

  private formatAuthError(raw: string): string {
    const lower = raw.toLowerCase();
    if (lower.includes('database error querying schema')) {
      return `Error interno en auth.users (${raw}). Borra el usuario y créalo desde Supabase → Authentication → Users.`;
    }
    if (lower.includes('invalid login credentials')) {
      return `Correo o contraseña incorrectos (${raw}). Verifica el correo/clave y que el proyecto Supabase sea jqzhqoutbgcttmbyklan.`;
    }
    if (lower.includes('email not confirmed')) {
      return `Correo sin confirmar (${raw}). Activa "Auto Confirm User" en Supabase → Authentication → Users.`;
    }
    return raw;
  }
}
