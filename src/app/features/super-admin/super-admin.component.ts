import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  OrderStatus,
  SettlementCycle,
  StoreAccentPreset,
  StoreStyleTag
} from '../../core/models/store.model';
import { PricePipe } from '../../core/pipes/price.pipe';
import { DevDemoService } from '../../core/services/dev-demo.service';
import { SuperAdminService } from '../../core/services/super-admin.service';
import { SupabaseService } from '../../core/services/supabase.service';

type SuperTab = 'stores' | 'orders' | 'settlements';

@Component({
  selector: 'app-super-admin',
  standalone: true,
  imports: [FormsModule, RouterLink, PricePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="min-h-screen bg-dark-deep text-zinc-100 p-4 sm:p-6 max-w-6xl mx-auto">
      <header class="border-b border-dark-border pb-4 mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-[11px] font-mono uppercase tracking-widest text-zinc-400">Operador Central &amp; Logística</p>
          <h1 class="text-2xl font-display font-bold text-white">SuperAdmin</h1>
        </div>
        <div class="flex items-center gap-3">
          <a routerLink="/" class="text-xs font-mono text-zinc-400 hover:text-white transition">Marketplace</a>
          <button
            type="button"
            (click)="logout()"
            class="px-3 py-1.5 text-xs font-mono rounded border border-dark-border bg-dark-card hover:border-white/30 transition"
          >
            Salir
          </button>
        </div>
      </header>

      <nav class="flex flex-wrap gap-2 mb-6 border-b border-dark-border pb-3">
        <button
          type="button"
          (click)="activeTab.set('stores')"
          class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
          [class]="activeTab() === 'stores' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
        >
          Tiendas ({{ superAdmin.stores().length }})
        </button>
        <button
          type="button"
          (click)="activeTab.set('orders')"
          class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
          [class]="activeTab() === 'orders' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
        >
          Ventas &amp; Logística ({{ superAdmin.orders().length }})
        </button>
        <button
          type="button"
          (click)="activeTab.set('settlements')"
          class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
          [class]="activeTab() === 'settlements' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
        >
          Liquidaciones ({{ superAdmin.settlements().length }})
        </button>
      </nav>

      @if (superAdmin.error()) {
        <div class="mb-6 rounded border border-crimson/40 bg-crimson/10 p-3 text-xs font-mono text-crimson">
          {{ superAdmin.error() }}
        </div>
      }

      @if (activeTab() === 'stores') {
        <div class="grid gap-6 lg:grid-cols-12">
          <!-- Nueva Tienda -->
          <form (ngSubmit)="submitStore()" class="lg:col-span-5 space-y-4 rounded-lg border border-dark-border bg-dark-card p-5">
            <h2 class="text-sm font-mono uppercase tracking-wider text-white">Crear Tienda Multi-Tenant</h2>

            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Nombre</label>
                <input name="name" required [(ngModel)]="storeName" placeholder="Ej. Nocturne Studio" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white" />
              </div>
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Slug (/t/slug)</label>
                <input name="slug" required [(ngModel)]="storeSlug" placeholder="nocturne-studio" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white" />
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Rubro / Estilo</label>
                <select name="styleTag" [(ngModel)]="styleTag" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white">
                  <option value="URBANO">URBANO</option>
                  <option value="FORMAL / TRABAJO">FORMAL / TRABAJO</option>
                  <option value="PERFUMERÍA">PERFUMERÍA</option>
                  <option value="RELOJERÍA">RELOJERÍA</option>
                  <option value="ACCESORIOS">ACCESORIOS</option>
                  <option value="DARK / GÓTICO">DARK / GÓTICO</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Acento Curado (5 presets)</label>
                <select name="accentPreset" [(ngModel)]="accentPreset" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white">
                  <option value="chrome">Plata / Cromo</option>
                  <option value="bone">Blanco Hueso</option>
                  <option value="champagne">Dorado Champán</option>
                  <option value="steel_blue">Azul Acero</option>
                  <option value="dark_crimson">Carmesí Oscuro</option>
                </select>
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-3">
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Comisión (%)</label>
                <input name="commissionPct" type="number" min="0" max="50" step="0.5" [(ngModel)]="commissionPct" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white" />
              </div>
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Envío (COP)</label>
                <input name="shippingFeeCop" type="number" min="0" [(ngModel)]="shippingFeeCop" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white" />
              </div>
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Corte</label>
                <select name="settlementCycle" [(ngModel)]="settlementCycle" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white">
                  <option value="direct">Directo</option>
                  <option value="weekly">Semanal</option>
                  <option value="biweekly">Quincenal</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              [disabled]="superAdmin.busy()"
              class="w-full rounded bg-white py-2.5 text-xs font-bold uppercase tracking-widest text-black hover:bg-zinc-200 disabled:opacity-50 transition"
            >
              {{ superAdmin.busy() ? 'Guardando...' : 'Crear Tienda' }}
            </button>
          </form>

          <!-- Lista de Tiendas -->
          <div class="lg:col-span-7 space-y-3">
            @for (st of superAdmin.stores(); track st.id) {
              <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
                <div>
                  <div class="flex items-center gap-2">
                    <span class="font-semibold text-sm text-white">{{ st.name }}</span>
                    <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-dark-surface text-zinc-300">{{ st.styleTag }}</span>
                  </div>
                  <p class="text-xs font-mono text-zinc-400 mt-1">
                    <a [routerLink]="['/t', st.slug]" class="underline hover:text-white">/t/{{ st.slug }}</a>
                    · Comisión {{ (st.commissionBps / 100) }}% · Envío {{ (st.shippingFeeCents / 100) | price }} · {{ st.settlementCycle }}
                  </p>
                </div>
                <button
                  type="button"
                  (click)="superAdmin.toggleStoreActive(st)"
                  class="px-3 py-1 text-[11px] font-mono uppercase rounded border transition"
                  [class]="st.isActive ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10' : 'border-zinc-700 text-zinc-500 bg-dark-surface'"
                >
                  {{ st.isActive ? 'Activa' : 'Suspendida' }}
                </button>
              </div>
            } @empty {
              <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
                No hay tiendas creadas todavía.
              </div>
            }
          </div>
        </div>
      } @else if (activeTab() === 'orders') {
        <div class="space-y-3">
          @for (ord of superAdmin.orders(); track ord.id) {
            <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
              <div class="space-y-1">
                <p class="font-mono text-xs font-bold text-white">
                  {{ ord.order_code }} · {{ storeNameMap()[ord.store_id] || 'Tienda' }}
                </p>
                <p class="text-xs text-zinc-400">
                  {{ ord.customer_name }} ({{ ord.customer_phone }}) — {{ ord.shipping_address }}, {{ ord.city }}
                </p>
                <p class="text-[11px] font-mono text-zinc-400">
                  Subtotal: {{ (ord.subtotal_cents / 100) | price }} · Comisión: {{ (ord.commission_cents / 100) | price }} · Neto: {{ (ord.net_to_store_cents / 100) | price }}
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                @if (ord.status === 'PENDIENTE') {
                  <button
                    type="button"
                    [disabled]="superAdmin.busy()"
                    (click)="superAdmin.confirmOrderAtomic(ord.id)"
                    class="px-3 py-1.5 text-[11px] font-mono font-bold uppercase rounded bg-white text-black hover:bg-zinc-200 transition"
                  >
                    Confirmar Stock (RPC)
                  </button>
                } @else {
                  <select
                    [value]="ord.status"
                    (change)="onStatusChange(ord.id, $any($event.target).value)"
                    aria-label="Estado logístico"
                    class="rounded bg-dark-surface border border-dark-border px-2.5 py-1.5 text-xs font-mono text-white"
                  >
                    <option value="CONFIRMADO">CONFIRMADO</option>
                    <option value="RECOGIDO_EN_TIENDA">RECOGIDO_EN_TIENDA</option>
                    <option value="EN_RUTA">EN_RUTA</option>
                    <option value="ENTREGADO">ENTREGADO</option>
                    <option value="CANCELADO">CANCELADO</option>
                  </select>
                }
              </div>
            </div>
          } @empty {
            <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
              No hay pedidos registrados.
            </div>
          }
        </div>
      } @else {
        <div class="grid gap-6 lg:grid-cols-12">
          <form (ngSubmit)="submitSettlement()" class="lg:col-span-4 space-y-4 rounded-lg border border-dark-border bg-dark-card p-5">
            <h2 class="text-sm font-mono uppercase tracking-wider text-white">Generar Lote de Liquidación</h2>
            <div>
              <label class="block text-[11px] font-mono text-zinc-400 mb-1">Tienda</label>
              <select name="settlementStoreId" required [(ngModel)]="settlementStoreId" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white">
                @for (st of superAdmin.stores(); track st.id) {
                  <option [value]="st.id">{{ st.name }} ({{ st.settlementCycle }})</option>
                }
              </select>
            </div>
            <div class="grid gap-2 sm:grid-cols-2">
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Desde</label>
                <input name="periodStart" type="date" required [(ngModel)]="periodStart" class="w-full rounded bg-dark-surface border border-dark-border px-2.5 py-2 text-xs text-white" />
              </div>
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Hasta</label>
                <input name="periodEnd" type="date" required [(ngModel)]="periodEnd" class="w-full rounded bg-dark-surface border border-dark-border px-2.5 py-2 text-xs text-white" />
              </div>
            </div>
            <button
              type="submit"
              [disabled]="superAdmin.busy()"
              class="w-full rounded bg-white py-2.5 text-xs font-bold uppercase tracking-widest text-black hover:bg-zinc-200 disabled:opacity-50 transition"
            >
              Calcular &amp; Crear Lote
            </button>
          </form>

          <div class="lg:col-span-8 space-y-3">
            @for (st of superAdmin.settlements(); track st.id) {
              <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4 text-xs font-mono">
                <div>
                  <p class="text-white font-bold">{{ storeNameMap()[st.store_id] || 'Tienda' }} · {{ st.period_start }} → {{ st.period_end }}</p>
                  <p class="text-zinc-400">
                    Venta: {{ (st.gross_cents / 100) | price }} − Comisión: {{ (st.commission_cents / 100) | price }} − Envío: {{ (st.shipping_cents / 100) | price }}
                  </p>
                  <p class="text-emerald-400 font-bold mt-1">Neto a transferir: {{ (st.net_paid_cents / 100) | price }}</p>
                </div>
                @if (st.status === 'PENDIENTE') {
                  <button
                    type="button"
                    (click)="superAdmin.markSettlementPaid(st.id)"
                    class="px-3 py-1.5 rounded bg-emerald-500 text-black font-bold uppercase hover:bg-emerald-400 transition"
                  >
                    Marcar Pagado
                  </button>
                } @else {
                  <span class="px-3 py-1 rounded border border-emerald-500/40 text-emerald-400 bg-emerald-500/10">PAGADO</span>
                }
              </div>
            } @empty {
              <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
                No hay lotes de liquidación generados.
              </div>
            }
          </div>
        </div>
      }
    </section>
  `
})
export class SuperAdminComponent implements OnInit {
  readonly superAdmin = inject(SuperAdminService);
  private readonly demo = inject(DevDemoService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  readonly activeTab = signal<SuperTab>('stores');

  storeName = '';
  storeSlug = '';
  styleTag: StoreStyleTag = 'URBANO';
  accentPreset: StoreAccentPreset = 'chrome';
  commissionPct = 10;
  shippingFeeCop = 12000;
  settlementCycle: SettlementCycle = 'weekly';

  settlementStoreId = '';
  periodStart = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  periodEnd = new Date().toISOString().slice(0, 10);

  readonly storeNameMap = computed(() => {
    const map: Record<string, string> = {};
    for (const s of this.superAdmin.stores()) map[s.id] = s.name;
    return map;
  });

  ngOnInit(): void {
    void this.superAdmin.loadAll();
  }

  async submitStore(): Promise<void> {
    if (!this.storeName.trim() || !this.storeSlug.trim()) return;
    await this.superAdmin.createStore({
      name: this.storeName,
      slug: this.storeSlug,
      styleTag: this.styleTag,
      accentPreset: this.accentPreset,
      commissionPct: this.commissionPct,
      shippingFeeCop: this.shippingFeeCop,
      settlementCycle: this.settlementCycle
    });
    if (!this.superAdmin.error()) {
      this.storeName = '';
      this.storeSlug = '';
    }
  }

  onStatusChange(orderId: string, status: OrderStatus): void {
    void this.superAdmin.updateOrderStatus(orderId, status);
  }

  async submitSettlement(): Promise<void> {
    if (!this.settlementStoreId) return;
    await this.superAdmin.generateSettlement(this.settlementStoreId, this.periodStart, this.periodEnd);
  }

  async logout(): Promise<void> {
    this.demo.clearDemoRole();
    await this.supabase.signOut();
    await this.router.navigate(['/']);
  }
}
