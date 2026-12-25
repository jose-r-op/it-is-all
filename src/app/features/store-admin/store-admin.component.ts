import { ChangeDetectionStrategy, Component, signal } from '@angular/core';

@Component({
  selector: 'app-store-admin',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="min-h-screen bg-dark-deep text-zinc-100 p-6 max-w-6xl mx-auto">
      <header class="border-b border-dark-border pb-4 mb-6 flex items-center justify-between">
        <div>
          <p class="text-xs uppercase tracking-widest text-zinc-400">Panel Aislado por Tienda</p>
          <h1 class="text-2xl font-display font-bold">Admin de Tienda</h1>
        </div>
        <span class="px-3 py-1 text-xs rounded border border-dark-border bg-dark-card">
          {{ storeStatus() }}
        </span>
      </header>
      <div class="grid gap-4 md:grid-cols-3">
        <div class="p-4 rounded bg-dark-card border border-dark-border">
          <p class="text-xs text-zinc-400">Catálogo y Media</p>
          <p class="text-sm mt-1">Hasta 5 fotos WebP + 1 video ≤ 6s por producto.</p>
        </div>
        <div class="p-4 rounded bg-dark-card border border-dark-border">
          <p class="text-xs text-zinc-400">Pedidos Asignados</p>
          <p class="text-sm mt-1">Trazabilidad en tiempo real desde logística central.</p>
        </div>
        <div class="p-4 rounded bg-dark-card border border-dark-border">
          <p class="text-xs text-zinc-400">Estado de Cuenta</p>
          <p class="text-sm mt-1">Ventas confirmadas, comisión retenida y liquidaciones.</p>
        </div>
      </div>
    </section>
  `
})
export class StoreAdminComponent {
  readonly storeStatus = signal('RLS Activo');
}
