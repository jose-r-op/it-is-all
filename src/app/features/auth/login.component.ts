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
      <div class="w-full max-w-md bg-dark-card border border-dark-border rounded-lg p-6 space-y-6">
        <div class="text-center space-y-1">
          <a routerLink="/" class="font-gothic text-3xl tracking-wider text-white">IT IS ALL</a>
          <p class="text-xs uppercase tracking-widest text-zinc-400">Acceso Administrativo</p>
        </div>

        <form (ngSubmit)="submit()" class="space-y-4">
          <div>
            <label for="email" class="block text-xs uppercase tracking-wider text-zinc-400 mb-1">Correo</label>
            <input
              id="email"
              name="email"
              type="email"
              required
              [(ngModel)]="email"
              class="w-full px-3 py-2 rounded bg-dark-surface border border-dark-border text-sm text-white focus:outline-none focus:border-white/30"
              placeholder="admin@itisall.co"
            />
          </div>

          <div>
            <label for="password" class="block text-xs uppercase tracking-wider text-zinc-400 mb-1">Contraseña</label>
            <input
              id="password"
              name="password"
              type="password"
              required
              [(ngModel)]="password"
              class="w-full px-3 py-2 rounded bg-dark-surface border border-dark-border text-sm text-white focus:outline-none focus:border-white/30"
              placeholder="••••••••"
            />
          </div>

          @if (errorMsg()) {
            <p class="text-xs text-crimson bg-crimson/10 border border-crimson/30 rounded px-3 py-2">
              {{ errorMsg() }}
            </p>
          }

          <button
            type="submit"
            [disabled]="loading()"
            class="w-full py-2.5 rounded text-xs font-semibold uppercase tracking-widest bg-white text-black hover:bg-zinc-200 disabled:opacity-50 transition"
          >
            {{ loading() ? 'Verificando...' : 'Ingresar' }}
          </button>
        </form>

        <div class="text-center">
          <a routerLink="/" class="text-xs text-zinc-400 hover:text-white transition">← Volver al catálogo</a>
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
  readonly loading = signal(false);
  readonly errorMsg = signal<string | null>(null);

  async submit(): Promise<void> {
    this.loading.set(true);
    this.errorMsg.set(null);

    const { role, error } = await this.supabase.signIn(this.email.trim(), this.password);
    this.loading.set(false);

    if (error) {
      this.errorMsg.set(error);
      return;
    }

    if (role === 'super_admin') {
      await this.router.navigate(['/super-admin']);
    } else if (role === 'store_admin') {
      await this.router.navigate(['/tienda-admin']);
    } else {
      this.errorMsg.set('Tu usuario no tiene un rol administrativo asignado en app_metadata.role.');
    }
  }
}
