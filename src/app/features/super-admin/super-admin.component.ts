import { ChangeDetectionStrategy, Component, HostListener, OnInit, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  LogisticsMode,
  OrderStatus,
  SettlementCycle,
  StoreAccentPreset,
  StoreProfile,
  StoreStyleTag
} from '../../core/models/store.model';
import { PricePipe } from '../../core/pipes/price.pipe';
import { SuperAdminService } from '../../core/services/super-admin.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { StoreAdminComponent } from '../store-admin/store-admin.component';

type SuperTab = 'my_store' | 'stores' | 'orders' | 'sales' | 'settlements';
type OrderFilter = 'all' | 'pending' | 'own_logistics' | 'store_logistics' | 'delivered';
type StatsPeriod = 'all' | '7d' | '30d' | 'month';

interface AccentOption {
  value: StoreAccentPreset;
  label: string;
  hex: string;
  hint: string;
}

const ACCENT_OPTIONS: AccentOption[] = [
  { value: 'chrome', label: 'Plata / Cromo', hex: '#d4d4d8', hint: 'Sobrio, urbano y neutro' },
  { value: 'bone', label: 'Blanco Hueso', hex: '#f5f5f0', hint: 'Minimalista editorial' },
  { value: 'champagne', label: 'Dorado Champán', hex: '#d4af37', hint: 'Ideal perfumería y lujo' },
  { value: 'steel_blue', label: 'Azul Acero', hex: '#60a5fa', hint: 'Relojería, tech y formal' },
  { value: 'dark_crimson', label: 'Carmesí Oscuro', hex: '#e11d48', hint: 'Alto impacto darkwear' }
];

const COMMISSION_PRESETS = [8, 10, 12, 15];

const OPERATIVE_CHECKLIST = [
  'Pedidos centralizados en WhatsApp logístico (código ORD)',
  'Descuento atómico de inventario al confirmar venta',
  'Catálogo optimizado (fotos WebP + video corto ≤ 6s)',
  'Cliente paga envío encima del subtotal; tienda recibe subtotal − comisión'
];

@Component({
  selector: 'app-super-admin',
  standalone: true,
  imports: [FormsModule, RouterLink, PricePipe, StoreAdminComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="min-h-screen bg-dark-deep text-zinc-100 p-4 sm:p-6 max-w-6xl mx-auto">
      <header class="border-b border-dark-border pb-4 mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-[11px] font-mono uppercase tracking-widest text-zinc-400">Operador Central &amp; Logística</p>
          <h1 class="text-2xl font-display font-bold text-white">SuperAdmin</h1>
        </div>
        <div class="flex items-center gap-3 relative">
          <button
            type="button"
            (click)="toggleNotifications()"
            class="relative inline-flex items-center gap-2 px-3 py-1.5 text-xs font-mono rounded border transition"
            [class]="totalPendingAlerts() > 0 ? 'border-amber-400/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20' : 'border-dark-border bg-dark-card text-zinc-300 hover:border-white/30'"
            [attr.aria-expanded]="notificationsOpen()"
            aria-label="Abrir centro de pendientes"
          >
            <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />
            </svg>
            <span>Pendientes</span>
            @if (totalPendingAlerts() > 0) {
              <span class="flex h-4 min-w-4 items-center justify-center rounded-full bg-crimson px-1 text-[10px] font-bold text-white">
                {{ totalPendingAlerts() }}
              </span>
            }
          </button>
          <a routerLink="/" class="text-xs font-mono text-zinc-400 hover:text-white transition">Marketplace</a>
          <button
            type="button"
            (click)="logout()"
            class="px-3 py-1.5 text-xs font-mono rounded border border-dark-border bg-dark-card hover:border-white/30 transition"
          >
            Salir
          </button>

          <!-- Menú Didáctico de Notificaciones Pendientes -->
          @if (notificationsOpen()) {
            <div
              class="fixed inset-0 z-30"
              (click)="notificationsOpen.set(false)"
              aria-hidden="true"
            ></div>
            <div
              class="absolute right-0 top-11 z-40 w-[min(92vw,26rem)] rounded-xl border border-white/15 bg-[#111114] p-4 shadow-2xl space-y-3"
              role="region"
              aria-label="Centro de notificaciones pendientes"
            >
              <div class="flex items-center justify-between border-b border-dark-border pb-2.5">
                <div>
                  <p class="text-xs font-mono font-bold uppercase tracking-wider text-white">Centro de Pendientes</p>
                  <p class="text-[11px] text-zinc-400">Qué requiere tu atención ahora mismo</p>
                </div>
                <button
                  type="button"
                  (click)="notificationsOpen.set(false)"
                  aria-label="Cerrar pendientes"
                  class="rounded px-2 py-0.5 text-xs font-mono text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  ✕
                </button>
              </div>

              @if (totalPendingAlerts() === 0) {
                <div class="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
                  ✓ Todo al día. No hay ventas sin confirmar, envíos pendientes ni liquidaciones atrasadas.
                </div>
              } @else {
                <div class="space-y-2.5">
                  @if (pendingSalesCount() > 0) {
                    <div class="rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 space-y-2">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-mono font-bold text-amber-200">
                          1. Ventas por confirmar ({{ pendingSalesCount() }})
                        </p>
                        <button
                          type="button"
                          (click)="goToPendingAction('orders', 'pending')"
                          class="px-2.5 py-1 rounded bg-white text-black text-[10px] font-mono font-bold uppercase hover:bg-zinc-200 transition"
                        >
                          Revisar
                        </button>
                      </div>
                      <p class="text-[11px] text-zinc-300 leading-snug">
                        Pedidos recibidos por WhatsApp que esperan tu confirmación para apartar y descontar el inventario automáticamente.
                      </p>
                    </div>
                  }

                  @if (ownLogisticsActiveCount() > 0) {
                    <div class="rounded-lg border border-sky-400/30 bg-sky-500/10 p-3 space-y-2">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-mono font-bold text-sky-200">
                          2. Envíos con tu logística ({{ ownLogisticsActiveCount() }})
                        </p>
                        <button
                          type="button"
                          (click)="goToPendingAction('orders', 'own_logistics')"
                          class="px-2.5 py-1 rounded bg-white text-black text-[10px] font-mono font-bold uppercase hover:bg-zinc-200 transition"
                        >
                          Gestionar
                        </button>
                      </div>
                      <p class="text-[11px] text-zinc-300 leading-snug">
                        Ventas confirmadas que debes recoger en tienda o despachar con tu mensajería hasta marcarlas como entregadas.
                      </p>
                    </div>
                  }

                  @if (storeLogisticsActiveCount() > 0) {
                    <div class="rounded-lg border border-purple-400/30 bg-purple-500/10 p-3 space-y-2">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-mono font-bold text-purple-200">
                          3. Logística particular de tiendas ({{ storeLogisticsActiveCount() }})
                        </p>
                        <button
                          type="button"
                          (click)="goToPendingAction('orders', 'store_logistics')"
                          class="px-2.5 py-1 rounded border border-white/20 bg-dark-card text-white text-[10px] font-mono uppercase hover:border-white/50 transition"
                        >
                          Seguimiento
                        </button>
                      </div>
                      <p class="text-[11px] text-zinc-300 leading-snug">
                        Pedidos en curso donde cada tienda realiza su propio envío particular; aquí solo haces seguimiento.
                      </p>
                    </div>
                  }

                  @if (unsettledDeliveredCount() > 0 || pendingSettlementsCount() > 0) {
                    <div class="rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-3 space-y-2">
                      <div class="flex items-center justify-between gap-2">
                        <p class="text-xs font-mono font-bold text-emerald-200">
                          4. Liquidaciones pendientes ({{ unsettledDeliveredCount() + pendingSettlementsCount() }})
                        </p>
                        <button
                          type="button"
                          (click)="goToPendingAction('settlements')"
                          class="px-2.5 py-1 rounded bg-emerald-400 text-black text-[10px] font-mono font-bold uppercase hover:bg-emerald-300 transition"
                        >
                          Ir a cortes
                        </button>
                      </div>
                      <p class="text-[11px] text-zinc-300 leading-snug">
                        @if (unsettledDeliveredCount() > 0) {
                          <span>{{ unsettledDeliveredCount() }} entrega(s) lista(s) para generar lote de corte. </span>
                        }
                        @if (pendingSettlementsCount() > 0) {
                          <span>{{ pendingSettlementsCount() }} lote(s) pendiente(s) por transferir a la tienda.</span>
                        }
                      </p>
                    </div>
                  }
                </div>
              }
            </div>
          }
        </div>
      </header>

      <nav class="flex flex-wrap items-center justify-between gap-3 mb-6 border-b border-dark-border pb-3">
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            (click)="activeTab.set('my_store')"
            class="inline-flex items-center gap-2 px-4 py-2 text-xs font-mono uppercase rounded border transition"
            [class]="activeTab() === 'my_store' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-200 border-crimson/40 hover:border-crimson'"
          >
            <span class="h-2 w-2 rounded-full bg-[#ff2a4b]"></span>
            <span>Mi Tienda (IT IS ALL)</span>
          </button>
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
            Pedidos &amp; Logística ({{ superAdmin.orders().length }})
          </button>
          <button
            type="button"
            (click)="activeTab.set('sales')"
            class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
            [class]="activeTab() === 'sales' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Ventas por Tienda ({{ superAdmin.sales().length }})
          </button>
          <button
            type="button"
            (click)="activeTab.set('settlements')"
            class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
            [class]="activeTab() === 'settlements' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Liquidaciones ({{ superAdmin.settlements().length }})
          </button>
        </div>

        @if (activeTab() === 'stores') {
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              (click)="openCreateModal()"
              class="px-4 py-2 text-xs font-mono font-bold uppercase tracking-wider rounded bg-white text-black hover:bg-zinc-200 transition"
            >
              + Crear Tienda
            </button>
          </div>
        }
      </nav>

      @if (superAdmin.error()) {
        <div class="mb-6 rounded border border-crimson/40 bg-crimson/10 p-3 text-xs font-mono text-crimson" role="alert">
          {{ superAdmin.error() }}
        </div>
      }

      @if (superAdmin.successNotice()) {
        <div class="mb-6 rounded border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-mono text-emerald-300">
          ✓ {{ superAdmin.successNotice() }}
        </div>
      }

      @if (activeTab() === 'my_store') {
        @if (managedStore(); as own) {
          <div class="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-crimson/30 bg-dark-card p-4">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="rounded bg-crimson/20 border border-crimson/40 px-2 py-0.5 text-[10px] font-mono font-bold uppercase text-crimson">
                  {{ own.isOwnStore ? 'Tienda Oficial Propia · 0% Comisión' : 'Catálogo Administrado' }}
                </span>
                <span class="font-display text-base font-bold text-white">{{ own.name }}</span>
              </div>
              <p class="text-xs text-zinc-400">
                Publica aquí tus prendas (Bajo Pedido o En Stock único), fotos WebP, video ≤ 6s o importa desde tu Google Sheet/CSV.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              @if (superAdmin.stores().length > 1) {
                <select
                  [value]="own.id"
                  (change)="selectedManagedStoreId.set($any($event.target).value)"
                  aria-label="Seleccionar tienda a administrar"
                  class="rounded bg-dark-surface border border-dark-border px-3 py-1.5 text-xs font-mono text-white"
                >
                  @for (st of superAdmin.stores(); track st.id) {
                    <option [value]="st.id">{{ st.name }}{{ st.isOwnStore ? ' (Propia)' : '' }}</option>
                  }
                </select>
              }
              <a
                [routerLink]="['/t', own.slug]"
                class="px-3 py-1.5 text-xs font-mono uppercase rounded border border-white/25 bg-dark-surface text-white hover:border-white/60 transition"
              >
                Ver vitrina pública
              </a>
            </div>
          </div>

          @defer (on immediate) {
            <app-store-admin [storeId]="own.id" [embedded]="true" />
          } @placeholder {
            <div class="rounded-lg border border-dark-border bg-dark-card p-8 text-center text-xs font-mono text-zinc-400">
              Cargando módulo de tu tienda...
            </div>
          }
        } @else {
          <div class="rounded-xl border border-crimson/30 bg-dark-card p-8 text-center max-w-2xl mx-auto space-y-4">
            <p class="text-[11px] font-mono uppercase tracking-widest text-crimson">Módulo Tienda Propia del SuperAdmin</p>
            <h2 class="text-2xl font-display font-bold text-white">Activa tu Tienda Oficial IT IS ALL</h2>
            <p class="text-sm text-zinc-400 leading-relaxed">
              Como SuperAdmin puedes operar tu propia tienda oficial <strong>IT IS ALL</strong> (con <strong>0% de comisión</strong> y sin crear otro usuario aparte) para subir tus prendas bajo pedido o en stock único, fotos WebP, videos ≤ 6s e importar precios desde Google Sheets.
            </p>
            <div class="flex flex-wrap justify-center gap-3 pt-2">
              <button
                type="button"
                [disabled]="superAdmin.busy()"
                (click)="activateOwnOfficialStore()"
                class="px-6 py-3 rounded-lg bg-white text-black text-xs font-mono font-bold uppercase tracking-widest hover:bg-zinc-200 disabled:opacity-50 transition"
              >
                {{ superAdmin.busy() ? 'Activando tienda oficial...' : 'Activar Mi Tienda Oficial IT IS ALL' }}
              </button>
              <button
                type="button"
                (click)="openCreateModal(true)"
                class="px-5 py-3 rounded-lg border border-white/20 bg-dark-surface text-white text-xs font-mono uppercase hover:border-white/50 transition"
              >
                Crear con otro nombre
              </button>
            </div>
          </div>
        }
      } @else if (activeTab() === 'stores') {
        <div class="space-y-3">
          @for (st of superAdmin.stores(); track st.id) {
            <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
              <div class="space-y-1 max-w-2xl">
                <div class="flex flex-wrap items-center gap-2">
                  <span
                    class="h-2.5 w-2.5 rounded-full inline-block"
                    [style.backgroundColor]="accentHex(st.accentPreset)"
                    [attr.title]="'Acento: ' + accentLabel(st.accentPreset)"
                  ></span>
                  <span class="font-semibold text-sm text-white">{{ st.name }}</span>
                  @if (st.isOwnStore) {
                    <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-crimson/40 bg-crimson/15 text-crimson">PROPIA</span>
                  }
                  <span class="text-[10px] font-mono px-2 py-0.5 rounded bg-dark-surface text-zinc-300">{{ st.styleTag }}</span>
                  <span
                    class="text-[10px] font-mono px-2 py-0.5 rounded border"
                    [class]="st.logisticsMode === 'LOGISTICA_TIENDA' ? 'border-purple-400/40 text-purple-300 bg-purple-500/10' : 'border-sky-400/40 text-sky-300 bg-sky-500/10'"
                  >
                    {{ logisticsLabel(st.logisticsMode) }}
                  </span>
                  <span
                    class="text-[10px] font-mono px-2 py-0.5 rounded border"
                    [class]="st.isActive ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10' : 'border-zinc-700 text-zinc-400 bg-dark-surface'"
                  >
                    {{ st.isActive ? 'Activa' : 'Inactiva (prendas ocultas)' }}
                  </span>
                </div>
                @if (st.description) {
                  <p class="text-xs text-zinc-400">{{ st.description }}</p>
                }
                <p class="text-xs font-mono text-zinc-400">
                  Comisión {{ st.commissionBps / 100 }}% · Envío {{ (st.shippingFeeCents / 100) | price }} · Corte {{ cycleLabel(st.settlementCycle) }}
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                @if (st.isActive) {
                  <a
                    [routerLink]="['/t', st.slug]"
                    class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border border-white/20 bg-dark-surface text-white hover:border-white/50 transition"
                  >
                    Ver tienda
                  </a>
                }
                <button
                  type="button"
                  (click)="manageStoreCatalog(st.id)"
                  class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 transition"
                >
                  Subir Ropa / Catálogo
                </button>
                <button
                  type="button"
                  (click)="openEditModal(st)"
                  class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border border-dark-border bg-dark-surface text-zinc-200 hover:border-white/40 hover:text-white transition"
                >
                  Editar
                </button>
                <button
                  type="button"
                  (click)="superAdmin.toggleStoreActive(st)"
                  class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border transition"
                  [class]="st.isActive ? 'border-amber-400/40 text-amber-300 bg-amber-500/10 hover:bg-amber-500/20' : 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20'"
                >
                  {{ st.isActive ? 'Inactivar' : 'Reactivar' }}
                </button>
                <button
                  type="button"
                  [disabled]="superAdmin.busy()"
                  (click)="requestDeleteStore(st)"
                  class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border border-crimson/40 text-crimson bg-crimson/10 hover:bg-crimson/20 disabled:opacity-50 transition"
                >
                  Eliminar
                </button>
              </div>

              @if (confirmDeleteStore()?.id === st.id) {
                <div class="w-full rounded-lg border border-crimson/50 bg-crimson/10 p-3 flex flex-wrap items-center justify-between gap-3" role="alert">
                  <p class="text-xs font-mono text-zinc-200">
                    ¿Eliminar definitivamente <strong class="text-white">{{ st.name }}</strong>? Se borrarán sus prendas y su acceso asociado.
                  </p>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      (click)="confirmDeleteStore.set(null)"
                      class="px-3 py-1 text-[11px] font-mono uppercase rounded border border-dark-border bg-dark-surface text-zinc-300 hover:text-white transition"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      [disabled]="superAdmin.busy()"
                      (click)="confirmAndDeleteStore(st)"
                      class="px-3 py-1 text-[11px] font-mono font-bold uppercase rounded bg-crimson text-white hover:opacity-90 disabled:opacity-50 transition"
                    >
                      {{ superAdmin.busy() ? 'Eliminando...' : 'Sí, eliminar' }}
                    </button>
                  </div>
                </div>
              }
            </div>
          } @empty {
            <div class="rounded-lg border border-dashed border-dark-border p-12 text-center space-y-3">
              <p class="text-xs font-mono text-zinc-400">Aún no hay tiendas registradas en la plataforma.</p>
              <button
                type="button"
                (click)="openCreateModal()"
                class="px-4 py-2 text-xs font-mono font-bold uppercase rounded bg-white text-black hover:bg-zinc-200 transition"
              >
                + Crear tu primera tienda
              </button>
            </div>
          }
        </div>
      } @else if (activeTab() === 'orders') {
        <!-- Filtros rápidos didácticos -->
        <div class="flex flex-wrap gap-2 mb-4">
          <button
            type="button"
            (click)="orderFilter.set('all')"
            class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border transition"
            [class]="orderFilter() === 'all' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Todos ({{ superAdmin.orders().length }})
          </button>
          <button
            type="button"
            (click)="orderFilter.set('pending')"
            class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border transition"
            [class]="orderFilter() === 'pending' ? 'bg-amber-400 text-black border-amber-400 font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Por confirmar ({{ pendingSalesCount() }})
          </button>
          <button
            type="button"
            (click)="orderFilter.set('own_logistics')"
            class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border transition"
            [class]="orderFilter() === 'own_logistics' ? 'bg-sky-400 text-black border-sky-400 font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Logística propia ({{ ownLogisticsCount() }})
          </button>
          <button
            type="button"
            (click)="orderFilter.set('store_logistics')"
            class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border transition"
            [class]="orderFilter() === 'store_logistics' ? 'bg-purple-400 text-black border-purple-400 font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Despacha la tienda ({{ storeLogisticsCount() }})
          </button>
          <button
            type="button"
            (click)="orderFilter.set('delivered')"
            class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border transition"
            [class]="orderFilter() === 'delivered' ? 'bg-emerald-400 text-black border-emerald-400 font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
          >
            Entregados
          </button>
        </div>

        <div class="space-y-3">
          @for (ord of filteredOrders(); track ord.id) {
            <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="font-mono text-xs font-bold text-white">
                    {{ ord.order_code }} · {{ storeNameMap()[ord.store_id] || 'Tienda' }}
                  </p>
                  <span
                    class="text-[10px] font-mono px-2 py-0.5 rounded border"
                    [class]="(ord.logistics_mode || 'LOGISTICA_PROPIA') === 'LOGISTICA_TIENDA' ? 'border-purple-400/40 text-purple-300 bg-purple-500/10' : 'border-sky-400/40 text-sky-300 bg-sky-500/10'"
                  >
                    {{ logisticsLabel(ord.logistics_mode || 'LOGISTICA_PROPIA') }}
                  </span>
                </div>
                <p class="text-xs text-zinc-400">
                  {{ ord.customer_name }} ({{ ord.customer_phone }}) — {{ ord.shipping_address }}, {{ ord.city }}
                </p>
                <p class="text-[11px] font-mono text-zinc-400">
                  Subtotal: {{ (ord.subtotal_cents / 100) | price }} · Envío cliente: {{ (ord.shipping_fee_cents / 100) | price }} · Comisión: {{ (ord.commission_cents / 100) | price }} · Neto tienda: {{ (ord.net_to_store_cents / 100) | price }}
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <select
                  [value]="ord.logistics_mode || 'LOGISTICA_PROPIA'"
                  (change)="onLogisticsModeChange(ord.id, $any($event.target).value)"
                  aria-label="Responsable logístico"
                  class="rounded bg-dark-surface border border-dark-border px-2 py-1.5 text-[11px] font-mono text-zinc-200"
                >
                  <option value="LOGISTICA_PROPIA">Envío: Plataforma</option>
                  <option value="LOGISTICA_TIENDA">Envío: La Tienda</option>
                </select>

                @if (ord.status === 'PENDIENTE') {
                  <button
                    type="button"
                    [disabled]="superAdmin.busy()"
                    (click)="superAdmin.confirmOrderAtomic(ord.id)"
                    title="Confirma la venta y descuenta el inventario automáticamente"
                    class="px-3 py-1.5 text-[11px] font-mono font-bold uppercase rounded bg-white text-black hover:bg-zinc-200 transition"
                  >
                    Confirmar Venta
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
              No hay pedidos en este filtro.
            </div>
          }
        </div>
      } @else if (activeTab() === 'sales') {
        <div class="space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dark-border bg-dark-card p-4">
            <div>
              <p class="text-xs font-mono uppercase tracking-wider text-white">Estado de Cuenta Global &amp; Estadísticas de Ganancia</p>
              <p class="text-[11px] text-zinc-400 mt-0.5">
                Analítica consolidada de tu ganancia (tienda propia + comisiones + logística) frente al neto de las tiendas aliadas.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <div class="flex gap-1" role="group" aria-label="Periodo de estadísticas globales">
                @for (p of statsPeriods; track p.value) {
                  <button
                    type="button"
                    (click)="salesPeriod.set(p.value)"
                    class="px-2.5 py-1 text-[11px] font-mono uppercase rounded border transition"
                    [class]="salesPeriod() === p.value ? 'bg-white text-black border-white font-bold' : 'bg-dark-surface text-zinc-400 border-dark-border hover:text-white'"
                  >
                    {{ p.label }}
                  </button>
                }
              </div>
              <select
                [value]="salesStoreFilter()"
                (change)="salesStoreFilter.set($any($event.target).value)"
                aria-label="Filtrar ventas por tienda"
                class="rounded bg-dark-surface border border-dark-border px-3 py-1.5 text-xs font-mono text-white"
              >
                <option value="ALL">Todas las tiendas</option>
                @for (st of superAdmin.stores(); track st.id) {
                  <option [value]="st.id">{{ st.name }}{{ st.isOwnStore ? ' (Propia)' : '' }}</option>
                }
              </select>
            </div>
          </div>

          <!-- 4 KPI Cards: Mi Ganancia vs Ganancia Tiendas -->
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-lg border border-dark-border bg-dark-card p-4 space-y-1">
              <p class="text-[10px] font-mono uppercase text-zinc-400">Volumen Total (GMV)</p>
              <p class="text-xl font-mono font-bold text-white">{{ (globalProfitStats().grossCents / 100) | price }}</p>
              <p class="text-[11px] font-mono text-zinc-400">
                {{ globalProfitStats().salesCount }} venta(s) · Ticket: {{ (globalProfitStats().avgTicketCents / 100) | price }}
              </p>
            </div>

            <div class="rounded-lg border border-crimson/40 bg-crimson/5 p-4 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <p class="text-[10px] font-mono uppercase text-crimson">Mi Ganancia Total</p>
                <span class="rounded bg-crimson/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-crimson">
                  {{ globalProfitStats().myProfitSharePct }}%
                </span>
              </div>
              <p class="text-xl font-mono font-bold text-white">{{ (globalProfitStats().myTotalProfitCents / 100) | price }}</p>
              <p class="text-[10px] font-mono text-zinc-400 leading-snug">
                Propia: {{ (globalProfitStats().ownStoreNetCents / 100) | price }} · Comis.: {{ (globalProfitStats().allyCommissionCents / 100) | price }} · Env.: {{ (globalProfitStats().ownLogisticsShippingCents / 100) | price }}
              </p>
            </div>

            <div class="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <p class="text-[10px] font-mono uppercase text-emerald-300">Ganancia Tiendas Aliadas</p>
                <span class="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-emerald-300">
                  {{ globalProfitStats().alliesSharePct }}%
                </span>
              </div>
              <p class="text-xl font-mono font-bold text-emerald-400">{{ (globalProfitStats().alliesNetCents / 100) | price }}</p>
              <p class="text-[10px] font-mono text-zinc-400">
                Pagado: {{ (globalProfitStats().paidSettlementsCents / 100) | price }} · Por transferir: {{ (globalProfitStats().unpaidAlliesCents / 100) | price }}
              </p>
            </div>

            <div class="rounded-lg border border-dark-border bg-dark-card p-4 space-y-1">
              <p class="text-[10px] font-mono uppercase text-zinc-400">Desempeño Logístico</p>
              <p class="text-xl font-mono font-bold text-white">{{ globalProfitStats().deliveredPct }}% entregadas</p>
              <p class="text-[10px] font-mono text-zinc-400">
                Propia: {{ globalProfitStats().ownLogisticsCount }} · Tienda: {{ globalProfitStats().storeLogisticsCount }}
              </p>
            </div>
          </div>

          <!-- Distribución visual + Ranking por tienda -->
          <div class="grid gap-5 lg:grid-cols-12">
            <div class="lg:col-span-5 rounded-lg border border-dark-border bg-dark-card p-5 space-y-4">
              <div>
                <h3 class="text-xs font-mono uppercase tracking-wider text-white">Reparto Global del Recaudo</h3>
                <p class="text-[11px] text-zinc-400 mt-0.5">
                  Total recaudado (ventas + envíos): <strong class="text-white">{{ (globalProfitStats().totalCollectedCents / 100) | price }}</strong>
                </p>
              </div>

              <div class="h-4 w-full overflow-hidden rounded-full bg-dark-surface border border-dark-border flex">
                <div class="h-full bg-[#ff2a4b] transition-all" [style.width.%]="globalProfitStats().barMyOwnStorePct" title="Tu Tienda Propia"></div>
                <div class="h-full bg-amber-400 transition-all" [style.width.%]="globalProfitStats().barMyCommissionsPct" title="Tus Comisiones"></div>
                <div class="h-full bg-sky-400 transition-all" [style.width.%]="globalProfitStats().barMyShippingPct" title="Tus Envíos Propios"></div>
                <div class="h-full bg-emerald-400 transition-all" [style.width.%]="globalProfitStats().barAlliesNetPct" title="Neto Tiendas Aliadas"></div>
                @if (globalProfitStats().barStoreShippingPct > 0) {
                  <div class="h-full bg-purple-400 transition-all" [style.width.%]="globalProfitStats().barStoreShippingPct" title="Envíos Logística Tienda"></div>
                }
              </div>

              <div class="space-y-2 text-xs font-mono">
                <div class="flex items-center justify-between">
                  <span class="inline-flex items-center gap-2 text-zinc-300"><span class="h-2.5 w-2.5 rounded-sm bg-[#ff2a4b]"></span> Mi tienda propia ({{ globalProfitStats().barMyOwnStorePct }}%)</span>
                  <span class="font-bold text-white">{{ (globalProfitStats().ownStoreNetCents / 100) | price }}</span>
                </div>
                <div class="flex items-center justify-between">
                  <span class="inline-flex items-center gap-2 text-zinc-300"><span class="h-2.5 w-2.5 rounded-sm bg-amber-400"></span> Comisiones aliadas ({{ globalProfitStats().barMyCommissionsPct }}%)</span>
                  <span class="font-bold text-amber-300">{{ (globalProfitStats().allyCommissionCents / 100) | price }}</span>
                </div>
                <div class="flex items-center justify-between">
                  <span class="inline-flex items-center gap-2 text-zinc-300"><span class="h-2.5 w-2.5 rounded-sm bg-sky-400"></span> Envíos logística propia ({{ globalProfitStats().barMyShippingPct }}%)</span>
                  <span class="font-bold text-sky-300">{{ (globalProfitStats().ownLogisticsShippingCents / 100) | price }}</span>
                </div>
                <div class="flex items-center justify-between">
                  <span class="inline-flex items-center gap-2 text-zinc-300"><span class="h-2.5 w-2.5 rounded-sm bg-emerald-400"></span> Neto tiendas aliadas ({{ globalProfitStats().barAlliesNetPct }}%)</span>
                  <span class="font-bold text-emerald-400">{{ (globalProfitStats().alliesNetCents / 100) | price }}</span>
                </div>
                @if (globalProfitStats().storeLogisticsShippingCents > 0) {
                  <div class="flex items-center justify-between">
                    <span class="inline-flex items-center gap-2 text-zinc-300"><span class="h-2.5 w-2.5 rounded-sm bg-purple-400"></span> Envíos logística tienda ({{ globalProfitStats().barStoreShippingPct }}%)</span>
                    <span class="font-bold text-purple-300">{{ (globalProfitStats().storeLogisticsShippingCents / 100) | price }}</span>
                  </div>
                }
              </div>
            </div>

            <!-- Ranking comparativo por tienda -->
            <div class="lg:col-span-7 rounded-lg border border-dark-border bg-dark-card p-5 space-y-3">
              <div>
                <h3 class="text-xs font-mono uppercase tracking-wider text-white">Rendimiento por Tienda (Ganancia Tienda vs. Mi Ganancia)</h3>
                <p class="text-[11px] text-zinc-400 mt-0.5">Comparativa directa de facturación, utilidad de cada tienda y lo que te deja a ti</p>
              </div>

              <div class="space-y-3">
                @for (row of storeProfitBreakdown(); track row.storeId) {
                  <div class="rounded-lg border border-dark-border bg-dark-surface p-3 space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex items-center gap-2">
                        <span class="text-xs font-mono font-bold text-white">{{ row.storeName }}</span>
                        <span
                          class="rounded px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase"
                          [class]="row.isOwnStore ? 'bg-crimson/20 text-crimson' : 'bg-white/10 text-zinc-300'"
                        >
                          {{ row.isOwnStore ? 'PROPIA' : 'ALIADA' }}
                        </span>
                        <span class="text-[10px] font-mono text-zinc-400">{{ row.count }} venta(s)</span>
                      </div>
                      <span class="text-xs font-mono font-bold text-white">{{ (row.grossCents / 100) | price }}</span>
                    </div>

                    <div class="h-2 w-full overflow-hidden rounded-full bg-dark-deep flex">
                      <div class="h-full bg-emerald-400" [style.width.%]="row.storeBarPct" title="Ganancia tienda"></div>
                      <div class="h-full bg-[#ff2a4b]" [style.width.%]="row.myBarPct" title="Mi ganancia"></div>
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                      <span class="text-emerald-400">
                        {{ row.isOwnStore ? '100% Tienda Propia:' : 'Ganancia tienda:' }} {{ (row.storeNetCents / 100) | price }}
                      </span>
                      <span class="text-crimson font-bold">
                        Mi ganancia: {{ (row.myProfitCents / 100) | price }}
                      </span>
                    </div>
                  </div>
                } @empty {
                  <div class="rounded border border-dashed border-dark-border p-8 text-center text-xs font-mono text-zinc-500">
                    Cuando confirmes ventas verás aquí el ranking y comparativa de ganancia por cada tienda.
                  </div>
                }
              </div>
            </div>
          </div>

          <div class="space-y-3">
            <h3 class="text-xs font-mono uppercase tracking-wider text-zinc-300">Detalle de Ventas Confirmadas ({{ filteredSales().length }})</h3>
            @for (sale of filteredSales(); track sale.id) {
              <div class="rounded-lg border border-dark-border bg-dark-card p-4 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="font-mono text-xs font-bold text-white">{{ sale.order_code }}</span>
                    <span class="rounded bg-white/10 px-2 py-0.5 text-[10px] font-mono font-bold uppercase text-white">
                      {{ sale.store_name }}
                    </span>
                    <span
                      class="rounded border px-2 py-0.5 text-[10px] font-mono uppercase"
                      [class]="sale.sale_status === 'ENTREGADA' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : sale.sale_status === 'ANULADA' ? 'border-crimson/40 bg-crimson/10 text-crimson' : 'border-sky-400/40 bg-sky-500/10 text-sky-300'"
                    >
                      {{ sale.sale_status }}
                    </span>
                    <span class="text-[10px] font-mono text-zinc-400">
                      {{ logisticsLabel(sale.logistics_mode) }}
                    </span>
                  </div>
                  <span class="text-[11px] font-mono text-zinc-400">
                    Cliente: {{ sale.customer_name }}
                  </span>
                </div>

                @if (sale.items_snapshot && sale.items_snapshot.length > 0) {
                  <div class="flex flex-wrap gap-1.5">
                    @for (it of sale.items_snapshot; track $index) {
                      <span class="rounded border border-dark-border bg-dark-surface px-2 py-0.5 text-[11px] text-zinc-300">
                        {{ it.quantity }}× {{ it.product_name }} ({{ (it.unit_price_cents / 100) | price }})
                      </span>
                    }
                  </div>
                }

                <p class="text-[11px] font-mono text-zinc-400">
                  Bruto: {{ (sale.gross_cents / 100) | price }} · Comisión: {{ (sale.commission_cents / 100) | price }} · Envío cliente: {{ (sale.shipping_fee_cents / 100) | price }} · <span class="text-emerald-400 font-bold">Neto tienda: {{ (sale.net_to_store_cents / 100) | price }}</span>
                </p>
              </div>
            } @empty {
              <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
                Aún no hay ventas confirmadas en este filtro. Cuando confirmes un pedido aparecerá aquí con su tienda y detalle.
              </div>
            }
          </div>
        </div>
      } @else {
        <div class="grid gap-6 lg:grid-cols-12">
          <form (ngSubmit)="submitSettlement()" class="lg:col-span-4 space-y-4 rounded-lg border border-dark-border bg-dark-card p-5">
            <h2 class="text-sm font-mono uppercase tracking-wider text-white">Generar Lote de Liquidación</h2>
            <div>
              <label class="block text-[11px] font-mono text-zinc-400 mb-1">Tienda</label>
              <select name="settlementStoreId" required [(ngModel)]="settlementStoreId" class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white">
                @for (st of superAdmin.stores(); track st.id) {
                  <option [value]="st.id">{{ st.name }} ({{ cycleLabel(st.settlementCycle) }})</option>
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
              [disabled]="superAdmin.busy() || !settlementStoreId"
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
                    Venta: {{ (st.gross_cents / 100) | price }} − Comisión: {{ (st.commission_cents / 100) | price }} (Envío cliente: {{ (st.shipping_cents / 100) | price }})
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

      <!-- MODAL AUTODIDÁCTICO CREAR / EDITAR TIENDA -->
      @if (modalOpen()) {
        <div
          class="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm"
          (click)="requestCloseModal()"
          role="dialog"
          aria-modal="true"
          aria-labelledby="store-modal-title"
        >
          <div class="flex min-h-full items-start justify-center p-4 sm:py-8">
            <div
              class="relative my-auto w-full max-w-2xl rounded-xl border border-white/15 bg-[#111114] p-6 text-zinc-100 shadow-2xl"
              (click)="$event.stopPropagation()"
            >
            <!-- Cabecera del modal -->
            <div class="flex items-start justify-between border-b border-dark-border pb-4 mb-5">
              <div>
                <p class="text-[10px] font-mono uppercase tracking-widest text-zinc-400">
                  {{ editingStoreId() ? 'Editar configuración de tienda' : 'Asistente guiado de nueva tienda' }}
                </p>
                <h2 id="store-modal-title" class="text-lg font-display font-bold text-white mt-0.5">
                  {{ editingStoreId() ? 'Editar Tienda' : 'Crear Nueva Tienda' }}
                </h2>
              </div>
              <button
                type="button"
                (click)="requestCloseModal()"
                aria-label="Cerrar ventana"
                class="rounded-lg px-2.5 py-1 text-xs font-mono text-zinc-400 hover:bg-white/10 hover:text-white transition"
              >
                ✕
              </button>
            </div>

            <!-- Alerta de confirmación al intentar cerrar -->
            @if (confirmCloseOpen()) {
              <div class="mb-5 rounded-lg border border-amber-400/40 bg-amber-500/10 p-4 space-y-3" role="alert">
                <p class="text-xs font-mono font-bold text-amber-300 uppercase">
                  ¿Seguro que deseas cerrar sin guardar?
                </p>
                <p class="text-xs text-zinc-300">
                  Tienes datos en edición. Si cierras ahora se perderán los cambios que no hayas guardado.
                </p>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    (click)="confirmCloseOpen.set(false)"
                    class="px-3 py-1.5 rounded bg-white text-black text-xs font-mono font-bold uppercase hover:bg-zinc-200 transition"
                  >
                    Seguir editando
                  </button>
                  <button
                    type="button"
                    (click)="forceCloseModal()"
                    class="px-3 py-1.5 rounded border border-crimson/50 bg-crimson/15 text-crimson text-xs font-mono uppercase hover:bg-crimson/25 transition"
                  >
                    Cerrar sin guardar
                  </button>
                </div>
              </div>
            }

            <!-- Alerta de error visible DENTRO del modal -->
            @if (modalError() || superAdmin.error()) {
              <div class="mb-5 rounded-lg border border-crimson/50 bg-crimson/15 p-3.5 text-xs font-mono text-crimson space-y-1" role="alert">
                <p class="font-bold uppercase">No se pudo guardar la tienda</p>
                <p class="text-zinc-100">{{ modalError() || superAdmin.error() }}</p>
              </div>
            }

            <form (ngSubmit)="submitStore()" novalidate class="space-y-5">
              <!-- Tipo de administración (solo al crear) -->
              @if (!editingStoreId()) {
                <div class="space-y-2 rounded-lg border border-dark-border bg-dark-card p-4">
                  <p class="text-[11px] font-mono uppercase tracking-wider text-white">0. ¿Quién administrará esta tienda?</p>
                  <div class="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      (click)="selectStoreOwnership(false)"
                      class="rounded-lg border p-3 text-left transition"
                      [class]="!isOwnStore ? 'border-emerald-400 bg-emerald-500/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                    >
                      <p class="text-xs font-mono font-bold text-white">Tienda Aliada (Tercero)</p>
                      <p class="mt-0.5 text-[11px] text-zinc-400">Crea correo y contraseña propios en Supabase Auth para el dueño de esa tienda.</p>
                    </button>
                    <button
                      type="button"
                      (click)="selectStoreOwnership(true)"
                      class="rounded-lg border p-3 text-left transition"
                      [class]="isOwnStore ? 'border-crimson bg-crimson/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                    >
                      <p class="text-xs font-mono font-bold text-white">Tienda Propia (Operada por mí)</p>
                      <p class="mt-0.5 text-[11px] text-zinc-400">0% comisión. La administras directo con tu cuenta SuperAdmin sin crear otro usuario.</p>
                    </button>
                  </div>
                </div>
              }

              <!-- Paso 1: Identidad -->
              <div class="space-y-3 rounded-lg border border-dark-border bg-dark-card p-4">
                <p class="text-[11px] font-mono uppercase tracking-wider text-white">1. Identidad de la tienda</p>
                <div class="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">Nombre comercial *</label>
                    <input
                      name="storeName"
                      required
                      [(ngModel)]="storeName"
                      (ngModelChange)="markDirty()"
                      placeholder="Ej. Nocturne Studio"
                      class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                    />
                    <p class="mt-1 text-[10px] text-zinc-500">El enlace interno de la tienda se genera automáticamente.</p>
                  </div>
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">Categoría / Estilo principal</label>
                    <select
                      name="styleTag"
                      [(ngModel)]="styleTag"
                      (ngModelChange)="markDirty()"
                      class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                    >
                      <option value="URBANO">URBANO</option>
                      <option value="FORMAL / TRABAJO">FORMAL / TRABAJO</option>
                      <option value="PERFUMERÍA">PERFUMERÍA</option>
                      <option value="RELOJERÍA">RELOJERÍA</option>
                      <option value="ACCESORIOS">ACCESORIOS</option>
                      <option value="DARK / GÓTICO">DARK / GÓTICO</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label class="block text-[11px] font-mono text-zinc-300 mb-1">Etiqueta visible en tarjetas (Badge opcional)</label>
                  <input
                    name="storeBadgeLabel"
                    maxlength="32"
                    [(ngModel)]="storeBadgeLabel"
                    (ngModelChange)="markDirty()"
                    placeholder="Ej. NOCTURNE (si lo dejas vacío usa el nombre comercial)"
                    class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                  />
                </div>

                <div>
                  <label class="block text-[11px] font-mono text-zinc-300 mb-1">Contexto de la tienda (Opcional)</label>
                  <textarea
                    name="storeDescription"
                    rows="2"
                    [(ngModel)]="storeDescription"
                    (ngModelChange)="markDirty()"
                    placeholder="Ej. Especialistas en perfumería nicho árabe y extractos de larga duración con envío a todo el país..."
                    class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                  ></textarea>
                  <p class="mt-1 text-[10px] text-zinc-500">Aparece en el encabezado de la tienda para presentar la marca al cliente.</p>
                </div>

                <div class="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">URL Logo (Opcional)</label>
                    <input
                      name="logoUrl"
                      type="text"
                      [(ngModel)]="logoUrl"
                      (ngModelChange)="markDirty()"
                      placeholder="https://..."
                      class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">URL Banner (Opcional)</label>
                    <input
                      name="bannerUrl"
                      type="text"
                      [(ngModel)]="bannerUrl"
                      (ngModelChange)="markDirty()"
                      placeholder="https://..."
                      class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              <!-- Paso 2: Color de resalte curado -->
              <div class="space-y-3 rounded-lg border border-dark-border bg-dark-card p-4">
                <div>
                  <p class="text-[11px] font-mono uppercase tracking-wider text-white">2. Color de destaque (Acento Curado)</p>
                  <p class="text-[11px] text-zinc-400 mt-0.5">
                    El fondo oscuro de la plataforma siempre se mantiene igual; este único color solo pinta el botón principal y la etiqueta de estilo dentro de esta tienda.
                  </p>
                </div>
                <div class="grid gap-2 sm:grid-cols-5">
                  @for (opt of accentOptions; track opt.value) {
                    <button
                      type="button"
                      (click)="selectAccent(opt.value)"
                      class="flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition"
                      [class]="accentPreset === opt.value ? 'border-white bg-white/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                    >
                      <span class="h-4 w-4 rounded-full border border-white/20" [style.backgroundColor]="opt.hex"></span>
                      <span class="text-[11px] font-semibold text-white leading-tight">{{ opt.label }}</span>
                      <span class="text-[10px] text-zinc-400 leading-tight">{{ opt.hint }}</span>
                    </button>
                  }
                </div>
              </div>

              <!-- Paso 3: Comisión, Envío y Reglas Operativas -->
              <div class="space-y-3 rounded-lg border border-dark-border bg-dark-card p-4">
                <p class="text-[11px] font-mono uppercase tracking-wider text-white">3. Comisión, logística y reglas operativas</p>

                <div class="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">Comisión (%)</label>
                    <div class="flex flex-wrap gap-1 mb-1.5">
                      @for (pct of commissionPresets; track pct) {
                        <button
                          type="button"
                          (click)="setCommissionPreset(pct)"
                          class="px-2 py-0.5 text-[10px] font-mono rounded border transition"
                          [class]="commissionPct === pct ? 'bg-white text-black border-white font-bold' : 'bg-dark-surface text-zinc-300 border-dark-border hover:border-white/40'"
                        >
                          {{ pct }}%
                        </button>
                      }
                    </div>
                    <input
                      name="commissionPct"
                      type="number"
                      min="0"
                      max="50"
                      step="0.5"
                      [(ngModel)]="commissionPct"
                      (ngModelChange)="markDirty()"
                      class="w-full rounded bg-dark-surface border border-dark-border px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">Tarifa de envío (COP)</label>
                    <input
                      name="shippingFeeCop"
                      type="number"
                      min="0"
                      [(ngModel)]="shippingFeeCop"
                      (ngModelChange)="markDirty()"
                      class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label class="block text-[11px] font-mono text-zinc-300 mb-1">Frecuencia de liquidación</label>
                    <select
                      name="settlementCycle"
                      [(ngModel)]="settlementCycle"
                      (ngModelChange)="markDirty()"
                      class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                    >
                      <option value="direct">Directo por venta</option>
                      <option value="weekly">Corte semanal</option>
                      <option value="biweekly">Corte quincenal</option>
                    </select>
                  </div>
                </div>

                <!-- Responsable logístico por defecto -->
                <div class="space-y-2 pt-1">
                  <p class="text-[11px] font-mono text-zinc-300">¿Quién realiza el envío de esta tienda?</p>
                  <div class="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      (click)="selectLogisticsMode('LOGISTICA_PROPIA')"
                      class="rounded-lg border p-3 text-left transition"
                      [class]="logisticsMode === 'LOGISTICA_PROPIA' ? 'border-sky-400 bg-sky-500/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                    >
                      <p class="text-xs font-mono font-bold text-white">Logística Propia (Plataforma)</p>
                      <p class="mt-0.5 text-[11px] text-zinc-400">Tú recoges en la tienda y haces la entrega al cliente.</p>
                    </button>
                    <button
                      type="button"
                      (click)="selectLogisticsMode('LOGISTICA_TIENDA')"
                      class="rounded-lg border p-3 text-left transition"
                      [class]="logisticsMode === 'LOGISTICA_TIENDA' ? 'border-purple-400 bg-purple-500/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                    >
                      <p class="text-xs font-mono font-bold text-white">Logística Particular (La Tienda)</p>
                      <p class="mt-0.5 text-[11px] text-zinc-400">La tienda gestiona sus ventas y envíos por cuenta propia desde su panel.</p>
                    </button>
                  </div>
                </div>

                <!-- Resumen operativo -->
                <details class="rounded-lg border border-dark-border bg-dark-surface p-3">
                  <summary class="cursor-pointer text-xs font-mono text-zinc-300 select-none">
                    Flujo operativo incluido por defecto ({{ operativeChecklist.length }} reglas)
                  </summary>
                  <ul class="mt-2.5 space-y-1.5 text-xs text-zinc-400 list-disc pl-4">
                    @for (rule of operativeChecklist; track rule) {
                      <li>{{ rule }}</li>
                    }
                  </ul>
                </details>
              </div>

              <!-- Paso 4: Credenciales reales de acceso (solo al crear tienda aliada) -->
              @if (!editingStoreId() && !isOwnStore) {
                <div class="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
                  <div>
                    <p class="text-[11px] font-mono uppercase tracking-wider text-emerald-300">
                      4. Usuario y contraseña de acceso de la tienda (Supabase Auth)
                    </p>
                    <p class="text-[11px] text-zinc-400 mt-0.5">
                      Se creará una cuenta real con rol <code class="text-zinc-200">store_admin</code> aislada exclusivamente para esta tienda.
                    </p>
                  </div>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label class="block text-[11px] font-mono text-zinc-300 mb-1">Correo de acceso *</label>
                      <input
                        name="adminEmail"
                        type="email"
                        required
                        [(ngModel)]="adminEmail"
                        (ngModelChange)="markDirty()"
                        placeholder="tienda@dominio.com"
                        class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <div class="flex items-center justify-between mb-1">
                        <label class="block text-[11px] font-mono text-zinc-300">Contraseña inicial (min. 8) *</label>
                        <button
                          type="button"
                          (click)="generateStorePassword()"
                          class="text-[10px] font-mono uppercase text-emerald-300 hover:underline"
                        >
                          Generar segura
                        </button>
                      </div>
                      <div class="relative">
                        <input
                          name="adminPassword"
                          [type]="showStorePassword() ? 'text' : 'password'"
                          minlength="8"
                          required
                          [(ngModel)]="adminPassword"
                          (ngModelChange)="markDirty()"
                          placeholder="Mínimo 8 caracteres"
                          class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 pr-14 text-xs text-white"
                        />
                        <button
                          type="button"
                          (click)="showStorePassword.set(!showStorePassword())"
                          class="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono uppercase text-zinc-400 hover:text-white"
                        >
                          {{ showStorePassword() ? 'Ocultar' : 'Ver' }}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              }

              <!-- Paso 5: Estado Activa / Inactiva -->
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dark-border bg-dark-card p-4">
                <div>
                  <p class="text-xs font-mono uppercase text-white">Estado de la tienda</p>
                  <p class="text-[11px] text-zinc-400">
                    Si la marcas como <strong>Inactiva</strong>, todas sus prendas se desactivan automáticamente del catálogo público.
                  </p>
                </div>
                <label class="inline-flex items-center gap-2 cursor-pointer text-xs font-mono">
                  <input
                    name="storeIsActive"
                    type="checkbox"
                    [(ngModel)]="storeIsActive"
                    (ngModelChange)="markDirty()"
                    class="h-4 w-4 accent-emerald-400"
                  />
                  <span [class]="storeIsActive ? 'text-emerald-400 font-bold' : 'text-crimson font-bold'">
                    {{ storeIsActive ? 'ACTIVA' : 'INACTIVA' }}
                  </span>
                </label>
              </div>

              @if (modalError() || superAdmin.error()) {
                <div class="rounded-lg border border-crimson/50 bg-crimson/15 p-3 text-xs font-mono text-zinc-100" role="alert">
                  <span class="text-crimson font-bold">⚠ Error:</span> {{ modalError() || superAdmin.error() }}
                </div>
              }

              <!-- Acciones -->
              <div class="flex flex-wrap justify-end gap-3 pt-2 border-t border-dark-border">
                <button
                  type="button"
                  (click)="requestCloseModal()"
                  class="px-4 py-2 rounded border border-dark-border bg-dark-card text-xs font-mono uppercase text-zinc-300 hover:text-white transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  [disabled]="superAdmin.busy()"
                  class="px-5 py-2 rounded bg-white text-black text-xs font-bold uppercase tracking-widest hover:bg-zinc-200 disabled:opacity-50 transition"
                >
                  {{ superAdmin.busy() ? 'Guardando...' : editingStoreId() ? 'Guardar Cambios' : 'Crear Tienda' }}
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      }
    </section>
  `
})
export class SuperAdminComponent implements OnInit {
  readonly superAdmin = inject(SuperAdminService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  readonly accentOptions = ACCENT_OPTIONS;
  readonly commissionPresets = COMMISSION_PRESETS;
  readonly operativeChecklist = OPERATIVE_CHECKLIST;

  readonly activeTab = signal<SuperTab>('my_store');
  readonly orderFilter = signal<OrderFilter>('all');
  readonly salesStoreFilter = signal<string>('ALL');
  readonly salesPeriod = signal<StatsPeriod>('all');
  readonly statsPeriods: ReadonlyArray<{ value: StatsPeriod; label: string }> = [
    { value: 'all', label: 'Todo' },
    { value: '7d', label: '7 días' },
    { value: '30d', label: '30 días' },
    { value: 'month', label: 'Mes' }
  ];
  readonly selectedManagedStoreId = signal<string | null>(null);
  readonly notificationsOpen = signal(false);
  readonly modalOpen = signal(false);
  readonly editingStoreId = signal<string | null>(null);
  readonly formDirty = signal(false);
  readonly confirmCloseOpen = signal(false);
  readonly confirmDeleteStore = signal<StoreProfile | null>(null);
  readonly showStorePassword = signal(false);
  readonly modalError = signal<string | null>(null);

  storeName = '';
  storeBadgeLabel = '';
  storeDescription = '';
  logoUrl = '';
  bannerUrl = '';
  adminEmail = '';
  adminPassword = '';
  isOwnStore = false;
  styleTag: StoreStyleTag = 'URBANO';
  accentPreset: StoreAccentPreset = 'chrome';
  commissionPct = 10;
  shippingFeeCop = 12000;
  settlementCycle: SettlementCycle = 'weekly';
  logisticsMode: LogisticsMode = 'LOGISTICA_PROPIA';
  storeIsActive = true;

  settlementStoreId = '';
  periodStart = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  periodEnd = new Date().toISOString().slice(0, 10);

  readonly managedStore = computed(() => {
    const stores = this.superAdmin.stores();
    const selectedId = this.selectedManagedStoreId();
    if (selectedId) {
      const found = stores.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return stores.find((s) => s.isOwnStore || s.slug === 'it-is-all') ?? null;
  });

  readonly storeNameMap = computed(() => {
    const map: Record<string, string> = {};
    for (const s of this.superAdmin.stores()) map[s.id] = s.name;
    return map;
  });

  readonly pendingSalesCount = computed(
    () => this.superAdmin.orders().filter((o) => o.status === 'PENDIENTE').length
  );
  readonly ownLogisticsActiveCount = computed(
    () =>
      this.superAdmin
        .orders()
        .filter(
          (o) =>
            (o.logistics_mode || 'LOGISTICA_PROPIA') === 'LOGISTICA_PROPIA' &&
            (o.status === 'CONFIRMADO' || o.status === 'RECOGIDO_EN_TIENDA' || o.status === 'EN_RUTA')
        ).length
  );
  readonly storeLogisticsActiveCount = computed(
    () =>
      this.superAdmin
        .orders()
        .filter(
          (o) =>
            o.logistics_mode === 'LOGISTICA_TIENDA' &&
            (o.status === 'CONFIRMADO' || o.status === 'EN_RUTA')
        ).length
  );
  readonly ownLogisticsCount = computed(
    () =>
      this.superAdmin
        .orders()
        .filter((o) => (o.logistics_mode || 'LOGISTICA_PROPIA') === 'LOGISTICA_PROPIA').length
  );
  readonly storeLogisticsCount = computed(
    () => this.superAdmin.orders().filter((o) => o.logistics_mode === 'LOGISTICA_TIENDA').length
  );
  readonly unsettledDeliveredCount = computed(
    () =>
      this.superAdmin
        .orders()
        .filter((o) => o.status === 'ENTREGADO' && !o.settlement_id).length
  );
  readonly pendingSettlementsCount = computed(
    () => this.superAdmin.settlements().filter((s) => s.status === 'PENDIENTE').length
  );
  readonly totalPendingAlerts = computed(
    () =>
      this.pendingSalesCount() +
      this.ownLogisticsActiveCount() +
      this.storeLogisticsActiveCount() +
      this.unsettledDeliveredCount() +
      this.pendingSettlementsCount()
  );

  readonly filteredOrders = computed(() => {
    const filter = this.orderFilter();
    const list = this.superAdmin.orders();
    if (filter === 'pending') return list.filter((o) => o.status === 'PENDIENTE');
    if (filter === 'own_logistics')
      return list.filter((o) => (o.logistics_mode || 'LOGISTICA_PROPIA') === 'LOGISTICA_PROPIA');
    if (filter === 'store_logistics') return list.filter((o) => o.logistics_mode === 'LOGISTICA_TIENDA');
    if (filter === 'delivered') return list.filter((o) => o.status === 'ENTREGADO');
    return list;
  });

  /** Consolida `store_sales` + pedidos confirmados/entregados no duplicados para estadísticas exactas. */
  readonly consolidatedSales = computed(() => {
    const storeNames = this.storeNameMap();
    const byOrderId = new Map<
      string,
      {
        id: string;
        order_id: string;
        order_code: string;
        store_id: string;
        store_name: string;
        customer_name: string;
        items_snapshot: Array<{ product_id: string; product_name: string; quantity: number; unit_price_cents: number }>;
        gross_cents: number;
        commission_cents: number;
        shipping_fee_cents: number;
        net_to_store_cents: number;
        logistics_mode: LogisticsMode;
        sale_status: 'CONFIRMADA' | 'ENTREGADA' | 'ANULADA';
        confirmed_at: string;
      }
    >();

    for (const s of this.superAdmin.sales()) {
      byOrderId.set(s.order_id, s);
    }
    for (const o of this.superAdmin.orders()) {
      if (o.status === 'PENDIENTE' || byOrderId.has(o.id)) continue;
      byOrderId.set(o.id, {
        id: o.id,
        order_id: o.id,
        order_code: o.order_code,
        store_id: o.store_id,
        store_name: storeNames[o.store_id] || 'Tienda',
        customer_name: o.customer_name,
        items_snapshot: [],
        gross_cents: o.subtotal_cents,
        commission_cents: o.commission_cents,
        shipping_fee_cents: o.shipping_fee_cents,
        net_to_store_cents: o.net_to_store_cents,
        logistics_mode: o.logistics_mode || 'LOGISTICA_PROPIA',
        sale_status: o.status === 'ENTREGADO' ? 'ENTREGADA' : o.status === 'CANCELADO' ? 'ANULADA' : 'CONFIRMADA',
        confirmed_at: o.created_at
      });
    }

    return Array.from(byOrderId.values()).sort((a, b) => b.confirmed_at.localeCompare(a.confirmed_at));
  });

  readonly filteredSales = computed(() => {
    const storeId = this.salesStoreFilter();
    const period = this.salesPeriod();
    const now = Date.now();
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const cutoff =
      period === '7d' ? now - 7 * 86400000 : period === '30d' ? now - 30 * 86400000 : startOfMonth;

    return this.consolidatedSales().filter((s) => {
      if (storeId !== 'ALL' && s.store_id !== storeId) return false;
      if (period === 'all') return true;
      const ts = Date.parse(s.confirmed_at);
      return Number.isFinite(ts) ? ts >= cutoff : true;
    });
  });

  readonly globalProfitStats = computed(() => {
    const ownStoreIds = new Set(this.superAdmin.stores().filter((s) => s.isOwnStore).map((s) => s.id));
    let grossCents = 0;
    let ownStoreNetCents = 0;
    let allyCommissionCents = 0;
    let ownLogisticsShippingCents = 0;
    let storeLogisticsShippingCents = 0;
    let alliesNetCents = 0;
    let totalShippingCents = 0;
    let salesCount = 0;
    let deliveredCount = 0;
    let ownLogisticsCount = 0;
    let storeLogisticsCount = 0;

    for (const s of this.filteredSales()) {
      if (s.sale_status === 'ANULADA') continue;
      salesCount++;
      grossCents += s.gross_cents;
      totalShippingCents += s.shipping_fee_cents;

      if (s.sale_status === 'ENTREGADA') deliveredCount++;
      if (s.logistics_mode === 'LOGISTICA_TIENDA') {
        storeLogisticsCount++;
        storeLogisticsShippingCents += s.shipping_fee_cents;
      } else {
        ownLogisticsCount++;
        ownLogisticsShippingCents += s.shipping_fee_cents;
      }

      if (ownStoreIds.has(s.store_id)) {
        ownStoreNetCents += s.gross_cents;
      } else {
        allyCommissionCents += s.commission_cents;
        alliesNetCents += s.net_to_store_cents;
      }
    }

    const myTotalProfitCents = ownStoreNetCents + allyCommissionCents + ownLogisticsShippingCents;
    const totalCollectedCents = grossCents + totalShippingCents;
    const avgTicketCents = salesCount > 0 ? Math.round(grossCents / salesCount) : 0;
    const deliveredPct = salesCount > 0 ? Math.round((deliveredCount / salesCount) * 100) : 0;
    const myProfitSharePct =
      totalCollectedCents > 0 ? Math.round((myTotalProfitCents / totalCollectedCents) * 100) : 0;
    const alliesSharePct =
      totalCollectedCents > 0 ? Math.round((alliesNetCents / totalCollectedCents) * 100) : 0;

    const barMyOwnStorePct =
      totalCollectedCents > 0 ? Math.round((ownStoreNetCents / totalCollectedCents) * 100) : 0;
    const barMyCommissionsPct =
      totalCollectedCents > 0 ? Math.round((allyCommissionCents / totalCollectedCents) * 100) : 0;
    const barMyShippingPct =
      totalCollectedCents > 0 ? Math.round((ownLogisticsShippingCents / totalCollectedCents) * 100) : 0;
    const barAlliesNetPct =
      totalCollectedCents > 0 ? Math.round((alliesNetCents / totalCollectedCents) * 100) : 0;
    const barStoreShippingPct =
      totalCollectedCents > 0 && storeLogisticsShippingCents > 0
        ? Math.max(0, 100 - barMyOwnStorePct - barMyCommissionsPct - barMyShippingPct - barAlliesNetPct)
        : 0;

    const storeFilter = this.salesStoreFilter();
    const paidSettlementsCents = this.superAdmin
      .settlements()
      .filter((st) => st.status === 'PAGADO' && !ownStoreIds.has(st.store_id) && (storeFilter === 'ALL' || st.store_id === storeFilter))
      .reduce((sum, st) => sum + st.net_paid_cents, 0);
    const unpaidAlliesCents = Math.max(0, alliesNetCents - paidSettlementsCents);

    return {
      grossCents,
      ownStoreNetCents,
      allyCommissionCents,
      ownLogisticsShippingCents,
      storeLogisticsShippingCents,
      alliesNetCents,
      myTotalProfitCents,
      totalCollectedCents,
      salesCount,
      avgTicketCents,
      deliveredPct,
      ownLogisticsCount,
      storeLogisticsCount,
      myProfitSharePct,
      alliesSharePct,
      barMyOwnStorePct,
      barMyCommissionsPct,
      barMyShippingPct,
      barAlliesNetPct,
      barStoreShippingPct,
      paidSettlementsCents,
      unpaidAlliesCents
    };
  });

  readonly storeProfitBreakdown = computed(() => {
    const storeMap = new Map(this.superAdmin.stores().map((s) => [s.id, s]));
    const agg = new Map<
      string,
      { storeId: string; storeName: string; isOwnStore: boolean; count: number; grossCents: number; storeNetCents: number; myProfitCents: number }
    >();

    for (const s of this.filteredSales()) {
      if (s.sale_status === 'ANULADA') continue;
      const meta = storeMap.get(s.store_id);
      const isOwn = meta?.isOwnStore === true;
      const cur = agg.get(s.store_id) ?? {
        storeId: s.store_id,
        storeName: meta?.name || s.store_name,
        isOwnStore: isOwn,
        count: 0,
        grossCents: 0,
        storeNetCents: 0,
        myProfitCents: 0
      };
      cur.count++;
      cur.grossCents += s.gross_cents;
      const ownShip = s.logistics_mode === 'LOGISTICA_TIENDA' ? 0 : s.shipping_fee_cents;
      if (isOwn) {
        cur.storeNetCents += s.gross_cents;
        cur.myProfitCents += s.gross_cents + ownShip;
      } else {
        cur.storeNetCents += s.net_to_store_cents;
        cur.myProfitCents += s.commission_cents + ownShip;
      }
      agg.set(s.store_id, cur);
    }

    return Array.from(agg.values())
      .sort((a, b) => b.grossCents - a.grossCents)
      .map((r) => {
        const denom = Math.max(1, r.isOwnStore ? r.myProfitCents : r.storeNetCents + r.myProfitCents);
        const storeBarPct = r.isOwnStore ? 0 : Math.round((r.storeNetCents / denom) * 100);
        const myBarPct = r.isOwnStore ? 100 : Math.max(0, 100 - storeBarPct);
        return { ...r, storeBarPct, myBarPct };
      });
  });

  constructor() {
    effect(() => {
      const stores = this.superAdmin.stores();
      if (stores.length && !this.settlementStoreId) {
        this.settlementStoreId = stores[0].id;
      }
    });
  }

  ngOnInit(): void {
    void this.superAdmin.loadAll();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.modalOpen()) {
      this.requestCloseModal();
    } else if (this.notificationsOpen()) {
      this.notificationsOpen.set(false);
    }
  }

  toggleNotifications(): void {
    this.notificationsOpen.update((v) => !v);
  }

  goToPendingAction(tab: SuperTab, filter?: OrderFilter): void {
    this.activeTab.set(tab);
    if (filter) this.orderFilter.set(filter);
    this.notificationsOpen.set(false);
  }

  openCreateModal(asOwnStore = false): void {
    this.editingStoreId.set(null);
    this.modalError.set(null);
    this.superAdmin.error.set(null);
    this.isOwnStore = asOwnStore;
    this.storeName = '';
    this.storeBadgeLabel = '';
    this.storeDescription = '';
    this.logoUrl = '';
    this.bannerUrl = '';
    this.adminEmail = '';
    this.adminPassword = '';
    this.showStorePassword.set(false);
    this.styleTag = asOwnStore ? 'DARK / GÓTICO' : 'URBANO';
    this.accentPreset = asOwnStore ? 'dark_crimson' : 'chrome';
    this.commissionPct = asOwnStore ? 0 : 10;
    this.shippingFeeCop = 12000;
    this.settlementCycle = asOwnStore ? 'direct' : 'weekly';
    this.logisticsMode = 'LOGISTICA_PROPIA';
    this.storeIsActive = true;
    this.formDirty.set(false);
    this.confirmCloseOpen.set(false);
    this.modalOpen.set(true);
  }

  selectStoreOwnership(own: boolean): void {
    this.isOwnStore = own;
    this.commissionPct = own ? 0 : 10;
    this.modalError.set(null);
    this.markDirty();
  }

  async activateOwnOfficialStore(): Promise<void> {
    const created = await this.superAdmin.activateOfficialOwnStore();
    if (created) {
      this.selectedManagedStoreId.set(created.id);
      this.activeTab.set('my_store');
    }
  }

  manageStoreCatalog(storeId: string): void {
    this.selectedManagedStoreId.set(storeId);
    this.activeTab.set('my_store');
  }

  openEditModal(store: StoreProfile): void {
    this.editingStoreId.set(store.id);
    this.modalError.set(null);
    this.superAdmin.error.set(null);
    this.isOwnStore = store.isOwnStore;
    this.storeName = store.name;
    this.storeBadgeLabel = store.badgeLabel ?? '';
    this.storeDescription = store.description ?? '';
    this.logoUrl = store.logoUrl ?? '';
    this.bannerUrl = store.bannerUrl ?? '';
    this.styleTag = store.styleTag;
    this.accentPreset = store.accentPreset;
    this.commissionPct = store.commissionBps / 100;
    this.shippingFeeCop = Math.round(store.shippingFeeCents / 100);
    this.settlementCycle = store.settlementCycle;
    this.logisticsMode = store.logisticsMode ?? 'LOGISTICA_PROPIA';
    this.storeIsActive = store.isActive;
    this.formDirty.set(false);
    this.confirmCloseOpen.set(false);
    this.modalOpen.set(true);
  }

  markDirty(): void {
    this.formDirty.set(true);
  }

  selectAccent(preset: StoreAccentPreset): void {
    this.accentPreset = preset;
    this.markDirty();
  }

  selectLogisticsMode(mode: LogisticsMode): void {
    this.logisticsMode = mode;
    this.markDirty();
  }

  logisticsLabel(mode: LogisticsMode): string {
    return mode === 'LOGISTICA_TIENDA' ? 'Logística tienda' : 'Logística propia';
  }

  setCommissionPreset(pct: number): void {
    this.commissionPct = pct;
    this.markDirty();
  }

  generateStorePassword(): void {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    this.adminPassword = Array.from(bytes, (b) => chars[b % chars.length]).join('');
    this.showStorePassword.set(true);
    this.markDirty();
  }

  requestCloseModal(): void {
    if (this.formDirty() && !this.confirmCloseOpen()) {
      this.confirmCloseOpen.set(true);
      return;
    }
    this.forceCloseModal();
  }

  requestDeleteStore(store: StoreProfile): void {
    this.confirmDeleteStore.set(store);
  }

  async confirmAndDeleteStore(store: StoreProfile): Promise<void> {
    const ok = await this.superAdmin.deleteStore(store);
    if (ok) {
      this.confirmDeleteStore.set(null);
      if (this.selectedManagedStoreId() === store.id) {
        this.selectedManagedStoreId.set(null);
      }
    }
  }

  forceCloseModal(): void {
    this.modalOpen.set(false);
    this.confirmCloseOpen.set(false);
    this.formDirty.set(false);
    this.editingStoreId.set(null);
    this.modalError.set(null);
  }

  accentHex(preset: StoreAccentPreset): string {
    return ACCENT_OPTIONS.find((o) => o.value === preset)?.hex ?? '#d4d4d8';
  }

  accentLabel(preset: StoreAccentPreset): string {
    return ACCENT_OPTIONS.find((o) => o.value === preset)?.label ?? preset;
  }

  cycleLabel(cycle: SettlementCycle): string {
    if (cycle === 'direct') return 'Directo';
    if (cycle === 'biweekly') return 'Quincenal';
    return 'Semanal';
  }

  async submitStore(): Promise<void> {
    this.modalError.set(null);
    this.superAdmin.error.set(null);

    if (!this.storeName.trim()) {
      this.modalError.set('Escribe el Nombre comercial de la tienda.');
      return;
    }

    const cleanLogo = this.logoUrl.trim();
    const cleanBanner = this.bannerUrl.trim();
    if (cleanLogo && !/^https?:\/\//i.test(cleanLogo)) {
      this.modalError.set('La URL del Logo debe empezar con https:// (o déjala vacía).');
      return;
    }
    if (cleanBanner && !/^https?:\/\//i.test(cleanBanner)) {
      this.modalError.set('La URL del Banner debe empezar con https:// (o déjala vacía).');
      return;
    }

    if (!this.editingStoreId() && !this.isOwnStore) {
      const cleanEmail = this.adminEmail.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
        this.modalError.set('Ingresa un correo electrónico válido en el Paso 4 para el acceso de la tienda.');
        return;
      }
      if (this.adminPassword.length < 8) {
        this.modalError.set('La contraseña del Paso 4 debe tener mínimo 8 caracteres (puedes usar "Generar segura").');
        return;
      }
    }

    const payload = {
      name: this.storeName,
      badgeLabel: this.storeBadgeLabel,
      description: this.storeDescription,
      logoUrl: cleanLogo,
      bannerUrl: cleanBanner,
      styleTag: this.styleTag,
      accentPreset: this.accentPreset,
      commissionPct: this.isOwnStore ? 0 : this.commissionPct,
      shippingFeeCop: this.shippingFeeCop,
      settlementCycle: this.settlementCycle,
      logisticsMode: this.logisticsMode,
      isOwnStore: this.isOwnStore,
      isActive: this.storeIsActive,
      ...(!this.editingStoreId() && !this.isOwnStore
        ? { adminEmail: this.adminEmail.trim(), adminPassword: this.adminPassword }
        : {})
    };

    const editId = this.editingStoreId();
    const ok = editId
      ? await this.superAdmin.updateStore(editId, payload)
      : await this.superAdmin.createStore(payload);

    if (ok) {
      this.forceCloseModal();
    }
  }

  onStatusChange(orderId: string, status: OrderStatus): void {
    void this.superAdmin.updateOrderStatus(orderId, status);
  }

  onLogisticsModeChange(orderId: string, mode: LogisticsMode): void {
    void this.superAdmin.updateOrderLogisticsMode(orderId, mode);
  }

  async submitSettlement(): Promise<void> {
    if (!this.settlementStoreId) return;
    await this.superAdmin.generateSettlement(this.settlementStoreId, this.periodStart, this.periodEnd);
  }

  async logout(): Promise<void> {
    await this.supabase.signOut();
    await this.router.navigate(['/']);
  }
}
