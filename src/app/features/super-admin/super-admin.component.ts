import { ChangeDetectionStrategy, Component, signal } from '@angular/core';

@Component({
  selector: 'app-super-admin',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="min-h-screen bg-dark-deep text-zinc-100 p-6 max-w-6xl mx-auto">
      <header class="border-b border-dark-border pb-4 mb-6 flex items-center justify-between">
        <div>
          <p class="text-xs uppercase tracking-widest text-zinc-400">Operador Central &amp; Logística</p>
          <h1 class="text-2xl font-display font-bold">SuperAdmin</h1>
        </div>
        <span class="px-3 py-1 text-xs rounded border border-dark-border bg-dark-card">
          {{ platformStatus() }}
        </span>
      </header>
      <div class="grid gap-4 md:grid-cols-3">
        <div class="p-4 rounded bg-dark-card border border-dark-border">
          <p class="text-xs text-zinc-400">Tiendas Multi-Tenant</p>
          <p class="text-sm mt-1">Gestión de comisiones, tarifa de envío y preset de acento.</p>
        </div>
        <div class="p-4 rounded bg-dark-card border border-dark-border">
          <p class="text-xs text-zinc-400">Ventas y Logística</p>
          <p class="text-sm mt-1">Confirmación atómica de stock y control de entregas.</p>
        </div>
        <div class="p-4 rounded bg-dark-card border border-dark-border">
          <p class="text-xs text-zinc-400">Liquidaciones</p>
          <p class="text-sm mt-1">Cortes directo, semanal o quincenal (Venta - Comisión - Envío).</p>
        </div>
      </div>
    </section>
  `
})
export class SuperAdminComponent {
  readonly platformStatus = signal('Operación Central');
}
