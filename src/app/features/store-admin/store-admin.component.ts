import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ProductCategory, StockType, accentHexForPreset } from '../../core/models/store.model';
import { PricePipe } from '../../core/pipes/price.pipe';
import { DevDemoService } from '../../core/services/dev-demo.service';
import { MediaCompressionService } from '../../core/services/media-compression.service';
import { CsvImportProductRow, StoreAdminService } from '../../core/services/store-admin.service';
import { SupabaseService } from '../../core/services/supabase.service';

type AdminTab = 'catalog' | 'orders' | 'finance';

const VALID_CATEGORIES: ReadonlySet<ProductCategory> = new Set([
  'ropa',
  'sneakers',
  'lociones',
  'relojes',
  'gorras',
  'gafas',
  'accesorios'
]);

function splitCsvLine(line: string, delimiter: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseCopPrice(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function normalizeCategory(raw: string): ProductCategory {
  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (VALID_CATEGORIES.has(clean as ProductCategory)) return clean as ProductCategory;
  if (clean.includes('tenis') || clean.includes('zapat')) return 'sneakers';
  if (clean.includes('perfum') || clean.includes('locion')) return 'lociones';
  if (clean.includes('reloj')) return 'relojes';
  if (clean.includes('gorra')) return 'gorras';
  if (clean.includes('gafa') || clean.includes('lente')) return 'gafas';
  if (clean.includes('acces')) return 'accesorios';
  return 'ropa';
}

@Component({
  selector: 'app-store-admin',
  standalone: true,
  imports: [FormsModule, RouterLink, PricePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="min-h-screen bg-dark-deep text-zinc-100 p-4 sm:p-6 max-w-6xl mx-auto">
      <header class="border-b border-dark-border pb-4 mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-[11px] font-mono uppercase tracking-widest text-zinc-400">
            {{ admin.managedAsSuperAdmin() ? 'Gestión de Catálogo desde SuperAdmin' : 'Panel Aislado por Tienda (RLS)' }}
          </p>
          <h1 class="text-2xl font-display font-bold text-white">
            {{ admin.storeProfile()?.name || 'Admin de Tienda' }}
          </h1>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          @if (admin.managedAsSuperAdmin()) {
            <a
              routerLink="/super-admin"
              class="px-3 py-1.5 text-xs font-mono rounded border border-white/20 bg-dark-card text-white hover:border-white/50 transition"
            >
              ← SuperAdmin
            </a>
          }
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

      <!-- Tabs -->
      <nav class="flex gap-2 mb-6 border-b border-dark-border pb-3">
        <button
          type="button"
          (click)="activeTab.set('catalog')"
          class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
          [class]="activeTab() === 'catalog' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
        >
          Catálogo ({{ admin.products().length }})
        </button>
        <button
          type="button"
          (click)="activeTab.set('orders')"
          class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
          [class]="activeTab() === 'orders' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
        >
          Pedidos ({{ admin.orders().length }})
        </button>
        <button
          type="button"
          (click)="activeTab.set('finance')"
          class="px-4 py-2 text-xs font-mono uppercase rounded border transition"
          [class]="activeTab() === 'finance' ? 'bg-white text-black border-white font-bold' : 'bg-dark-card text-zinc-400 border-dark-border hover:text-white'"
        >
          Estado de Cuenta
        </button>
      </nav>

      @if (admin.error()) {
        <div class="mb-6 rounded border border-crimson/40 bg-crimson/10 p-3 text-xs font-mono text-crimson">
          {{ admin.error() }}
        </div>
      }

      @if (formError()) {
        <div class="mb-6 rounded border border-crimson/40 bg-crimson/10 p-3 text-xs font-mono text-crimson">
          {{ formError() }}
        </div>
      }

      @if (activeTab() === 'catalog') {
        <!-- Personalización de Etiqueta Visible (solo texto del badge) -->
        <div class="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
          <div class="space-y-1">
            <p class="text-xs font-mono uppercase tracking-wider text-white">Etiqueta visible de tu tienda en tarjetas</p>
            <div class="flex items-center gap-2 text-[11px] text-zinc-400">
              <span>Vista previa:</span>
              <span class="inline-flex items-center gap-1.5 rounded-md border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider text-white">
                <span class="h-2 w-2 rounded-full" [style.backgroundColor]="storeAccentHex()"></span>
                {{ badgeLabelInput.trim() || admin.storeProfile()?.name || 'MI TIENDA' }}
              </span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              name="badgeLabelInput"
              maxlength="32"
              [(ngModel)]="badgeLabelInput"
              placeholder="Ej. IT IS ALL"
              class="w-48 rounded bg-dark-surface border border-dark-border px-3 py-1.5 text-xs text-white"
            />
            <button
              type="button"
              [disabled]="admin.saving()"
              (click)="saveBadgeLabel()"
              class="px-3 py-1.5 rounded bg-white text-black text-xs font-mono font-bold uppercase hover:bg-zinc-200 disabled:opacity-50 transition"
            >
              Guardar etiqueta
            </button>
            @if (badgeSavedMsg()) {
              <span class="text-[11px] font-mono text-emerald-400">{{ badgeSavedMsg() }}</span>
            }
          </div>
        </div>

        <div class="grid gap-6 lg:grid-cols-12">
          <!-- Formulario Nuevo Producto -->
          <div class="lg:col-span-5 space-y-4">
          <form (ngSubmit)="submitProduct()" class="space-y-4 rounded-lg border border-dark-border bg-dark-card p-5">
            <h2 class="text-sm font-mono uppercase tracking-wider text-white">Nuevo Producto Multi-Categoría</h2>

            <!-- Modalidad: Bajo Pedido vs En Stock -->
            <div class="space-y-1.5">
              <p class="text-[11px] font-mono text-zinc-400">Modalidad de disponibilidad</p>
              <div class="grid gap-2 grid-cols-2">
                <button
                  type="button"
                  (click)="selectStockType('BAJO_PEDIDO')"
                  class="rounded-lg border p-2.5 text-left transition"
                  [class]="stockType === 'BAJO_PEDIDO' ? 'border-amber-400 bg-amber-500/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                >
                  <p class="text-xs font-mono font-bold text-white">Bajo Pedido</p>
                  <p class="text-[10px] text-zinc-400">Sin stock fijo (compras al pedir)</p>
                </button>
                <button
                  type="button"
                  (click)="selectStockType('EN_SITIO')"
                  class="rounded-lg border p-2.5 text-left transition"
                  [class]="stockType === 'EN_SITIO' ? 'border-emerald-400 bg-emerald-500/10' : 'border-dark-border bg-dark-surface hover:border-white/30'"
                >
                  <p class="text-xs font-mono font-bold text-white">En Stock (Físico)</p>
                  <p class="text-[10px] text-zinc-400">Ej. 1 prenda única disponible</p>
                </button>
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-2">
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Categoría</label>
                <select
                  name="category"
                  [(ngModel)]="category"
                  class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                >
                  <option value="ropa">Ropa</option>
                  <option value="sneakers">Sneakers</option>
                  <option value="lociones">Lociones / Perfumes</option>
                  <option value="relojes">Relojes</option>
                  <option value="gorras">Gorras</option>
                  <option value="gafas">Gafas</option>
                  <option value="accesorios">Accesorios</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Precio (COP)</label>
                <input
                  name="priceCop"
                  type="number"
                  min="1000"
                  required
                  [(ngModel)]="priceCop"
                  class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div class="grid gap-3 sm:grid-cols-3">
              <div [class]="stockType === 'EN_SITIO' ? 'sm:col-span-2' : 'sm:col-span-3'">
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Nombre</label>
                <input
                  name="name"
                  type="text"
                  required
                  [(ngModel)]="name"
                  placeholder="Ej. Hoodie Heavyweight Noir"
                  class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                />
              </div>
              @if (stockType === 'EN_SITIO') {
                <div>
                  <label class="block text-[11px] font-mono text-zinc-400 mb-1">Stock</label>
                  <input
                    name="stock"
                    type="number"
                    min="0"
                    required
                    [(ngModel)]="stock"
                    class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
                  />
                </div>
              }
            </div>

            <div>
              <label class="block text-[11px] font-mono text-zinc-400 mb-1">Tiempo de entrega (Opcional)</label>
              <input
                name="deliveryTime"
                type="text"
                [(ngModel)]="deliveryTime"
                [placeholder]="stockType === 'BAJO_PEDIDO' ? 'Ej. Bajo pedido · 2 a 4 días hábiles' : 'Ej. Entrega inmediata (1 prenda única)'"
                class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
              />
            </div>

            <div>
              <label class="block text-[11px] font-mono text-zinc-400 mb-1">Descripción</label>
              <textarea
                name="description"
                rows="2"
                [(ngModel)]="description"
                class="w-full rounded bg-dark-surface border border-dark-border px-3 py-2 text-xs text-white"
              ></textarea>
            </div>

            <!-- Atributos dinámicos jsonb por categoría -->
            <div class="rounded border border-dark-border bg-dark-surface p-3 space-y-3">
              <p class="text-[10px] font-mono uppercase tracking-widest text-zinc-400">Atributos de Categoría</p>

              @if (category === 'ropa' || category === 'sneakers') {
                <div class="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Tallas (coma)</label>
                    <input name="sizesInput" [(ngModel)]="sizesInput" placeholder="S, M, L, XL" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Fit / Horma</label>
                    <input name="fitInput" [(ngModel)]="fitInput" placeholder="Oversize / Regular" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                </div>
              } @else if (category === 'lociones') {
                <div class="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Volumen (ml)</label>
                    <input name="volumeMl" type="number" [(ngModel)]="volumeMl" placeholder="100" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Concentración</label>
                    <select name="concentration" [(ngModel)]="concentration" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white">
                      <option value="EDP">EDP (Eau de Parfum)</option>
                      <option value="EDT">EDT (Eau de Toilette)</option>
                      <option value="Extrait">Extrait de Parfum</option>
                    </select>
                  </div>
                </div>
              } @else if (category === 'relojes') {
                <div class="grid gap-2 sm:grid-cols-3">
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Diámetro (mm)</label>
                    <input name="diameterMm" type="number" [(ngModel)]="diameterMm" placeholder="42" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Material</label>
                    <input name="materialInput" [(ngModel)]="materialInput" placeholder="Acero" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Resistencia</label>
                    <input name="waterResistance" [(ngModel)]="waterResistance" placeholder="5ATM" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                </div>
              } @else {
                <div class="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Tipo / Estilo</label>
                    <input name="fitInput" [(ngModel)]="fitInput" placeholder="Snapback / Polarizado" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[10px] font-mono text-zinc-400 mb-1">Material / Ajuste</label>
                    <input name="materialInput" [(ngModel)]="materialInput" placeholder="Ajustable / Acero" class="w-full rounded bg-dark-deep border border-dark-border px-2.5 py-1.5 text-xs text-white" />
                  </div>
                </div>
              }
            </div>

            <!-- Fotos WebP + Video <= 6s -->
            <div class="space-y-3">
              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Fotos (máx. 5 — compresión automática a WebP)</label>
                <input
                  #imagesInput
                  type="file"
                  accept="image/*"
                  multiple
                  (change)="onImagesSelected($event)"
                  class="block w-full text-xs text-zinc-400 file:mr-3 file:rounded file:border-0 file:bg-dark-elevated file:px-3 file:py-1.5 file:text-xs file:text-white"
                />
                @if (selectedImages().length) {
                  <p class="mt-1 text-[10px] font-mono text-zinc-400">{{ selectedImages().length }} foto(s) lista(s) para WebP.</p>
                }
              </div>

              <div>
                <label class="block text-[11px] font-mono text-zinc-400 mb-1">Video corto (opcional, máx. 6s)</label>
                <input
                  #videoInput
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  (change)="onVideoSelected($event)"
                  class="block w-full text-xs text-zinc-400 file:mr-3 file:rounded file:border-0 file:bg-dark-elevated file:px-3 file:py-1.5 file:text-xs file:text-white"
                />
                @if (selectedVideo()) {
                  <p class="mt-1 text-[10px] font-mono text-emerald-400">{{ selectedVideo()!.name }} validado (≤ 6s).</p>
                }
              </div>
            </div>

            <button
              type="submit"
              [disabled]="admin.saving()"
              class="w-full rounded bg-white py-2.5 text-xs font-bold uppercase tracking-widest text-black hover:bg-zinc-200 disabled:opacity-50 transition"
            >
              {{ admin.saving() ? 'Comprimiendo y guardando...' : 'Publicar Producto' }}
            </button>
          </form>

          <!-- Importador masivo desde Google Sheets / Excel (CSV) -->
          <details class="rounded-lg border border-dark-border bg-dark-card p-4">
            <summary class="cursor-pointer text-xs font-mono uppercase tracking-wider text-white select-none">
              Importar catálogo desde Google Sheets / Excel (.csv)
            </summary>
            <div class="mt-3 space-y-3">
              <p class="text-[11px] text-zinc-400 leading-relaxed">
                En Google Sheets o Excel usa <strong>Archivo → Descargar → CSV (.csv)</strong> con columnas:
                <code class="text-zinc-200">nombre, categoria, precio, imagen_url, disponibilidad, stock, tallas, descripcion, tiempo_entrega</code>.
              </p>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  (click)="downloadCsvTemplate()"
                  class="px-3 py-1.5 rounded border border-white/20 bg-dark-surface text-[11px] font-mono text-zinc-200 hover:text-white transition"
                >
                  Descargar plantilla CSV
                </button>
              </div>
              <input
                #csvInput
                type="file"
                accept=".csv,.tsv,text/csv"
                (change)="onCsvSelected($event)"
                class="block w-full text-xs text-zinc-400 file:mr-3 file:rounded file:border-0 file:bg-dark-elevated file:px-3 file:py-1.5 file:text-xs file:text-white"
              />
              @if (csvPreview().length) {
                <div class="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2">
                  <p class="text-xs font-mono text-emerald-300">
                    {{ csvPreview().length }} producto(s) listo(s) para importar a la base de datos.
                  </p>
                  <button
                    type="button"
                    [disabled]="admin.saving()"
                    (click)="runCsvImport()"
                    class="w-full rounded bg-emerald-400 py-2 text-xs font-mono font-bold uppercase text-black hover:bg-emerald-300 disabled:opacity-50 transition"
                  >
                    Importar {{ csvPreview().length }} producto(s)
                  </button>
                </div>
              }
              @if (csvSuccessMsg()) {
                <p class="text-xs font-mono text-emerald-400">{{ csvSuccessMsg() }}</p>
              }
            </div>
          </details>
          </div>

          <!-- Listado de Productos -->
          <div class="lg:col-span-7 space-y-3">
            @for (prod of admin.products(); track prod.id) {
              <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
                <div class="space-y-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-dark-surface text-zinc-300">{{ prod.category }}</span>
                    <span
                      class="text-[10px] font-mono uppercase px-2 py-0.5 rounded border"
                      [class]="prod.stock_type === 'BAJO_PEDIDO' ? 'border-amber-400/40 text-amber-300 bg-amber-500/10' : 'border-emerald-400/40 text-emerald-300 bg-emerald-500/10'"
                    >
                      {{ prod.stock_type === 'BAJO_PEDIDO' ? 'Bajo pedido' : 'En stock' }}
                    </span>
                    <span class="font-semibold text-sm text-white">{{ prod.name }}</span>
                  </div>
                  <p class="text-xs font-mono text-zinc-400">
                    {{ (prod.price_cents / 100) | price }} · {{ prod.delivery_time || ((admin.mediaByProduct()[prod.id] || []).length + ' archivo(s) media') }}
                  </p>
                </div>

                <div class="flex items-center gap-2">
                  @if (prod.stock_type !== 'BAJO_PEDIDO') {
                    <input
                      type="number"
                      min="0"
                      [value]="prod.stock"
                      (change)="onStockChange(prod.id, $event)"
                      aria-label="Stock"
                      class="w-16 rounded bg-dark-surface border border-dark-border px-2 py-1 text-xs text-center text-white"
                    />
                  } @else {
                    <span class="text-[10px] font-mono text-zinc-500 px-2">Sin stock</span>
                  }
                  <button
                    type="button"
                    (click)="admin.toggleProductActive(prod)"
                    class="px-3 py-1 text-[11px] font-mono uppercase rounded border transition"
                    [class]="prod.is_active ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10' : 'border-zinc-700 text-zinc-500 bg-dark-surface'"
                  >
                    {{ prod.is_active ? 'Activo' : 'Pausado' }}
                  </button>
                </div>
              </div>
            } @empty {
              <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
                Aún no tienes productos en tu tienda. Crea el primero desde el formulario.
              </div>
            }
          </div>
        </div>
      } @else if (activeTab() === 'orders') {
        <div class="space-y-3">
          @for (ord of admin.orders(); track ord.id) {
            <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="font-mono text-xs font-bold text-white">{{ ord.order_code }} · {{ ord.customer_name }}</p>
                  <span
                    class="text-[10px] font-mono px-2 py-0.5 rounded border"
                    [class]="ord.logistics_mode === 'LOGISTICA_TIENDA' ? 'border-purple-400/40 text-purple-300 bg-purple-500/10' : 'border-sky-400/40 text-sky-300 bg-sky-500/10'"
                  >
                    {{ ord.logistics_mode === 'LOGISTICA_TIENDA' ? 'Logística particular (Tu tienda)' : 'Logística plataforma' }}
                  </span>
                </div>
                <p class="text-xs text-zinc-400">{{ ord.city }} · {{ ord.customer_phone }}</p>
                <p class="text-[11px] font-mono text-zinc-400">
                  Neto tienda: <span class="text-white">{{ (ord.net_to_store_cents / 100) | price }}</span>
                  · Envío cliente: {{ (ord.shipping_fee_cents / 100) | price }}
                  · Estado: <span class="text-white">{{ ord.status }}</span>
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                @if (ord.logistics_mode === 'LOGISTICA_TIENDA') {
                  @if (ord.status === 'PENDIENTE') {
                    <button
                      type="button"
                      [disabled]="admin.saving()"
                      (click)="admin.manageOwnLogisticsOrder(ord.id, 'CONFIRMADO')"
                      class="px-3 py-1.5 text-[11px] font-mono font-bold uppercase rounded bg-white text-black hover:bg-zinc-200 transition"
                    >
                      Confirmar Venta
                    </button>
                    <button
                      type="button"
                      [disabled]="admin.saving()"
                      (click)="admin.manageOwnLogisticsOrder(ord.id, 'CANCELADO')"
                      class="px-3 py-1.5 text-[11px] font-mono uppercase rounded border border-crimson/40 text-crimson bg-crimson/10 hover:bg-crimson/20 transition"
                    >
                      Cancelar
                    </button>
                  } @else if (ord.status === 'CONFIRMADO') {
                    <button
                      type="button"
                      [disabled]="admin.saving()"
                      (click)="admin.manageOwnLogisticsOrder(ord.id, 'EN_RUTA')"
                      class="px-3 py-1.5 text-[11px] font-mono font-bold uppercase rounded bg-purple-400 text-black hover:bg-purple-300 transition"
                    >
                      Despachar (En Ruta)
                    </button>
                    <button
                      type="button"
                      [disabled]="admin.saving()"
                      (click)="admin.manageOwnLogisticsOrder(ord.id, 'ENTREGADO')"
                      class="px-3 py-1.5 text-[11px] font-mono font-bold uppercase rounded bg-emerald-400 text-black hover:bg-emerald-300 transition"
                    >
                      Marcar Entregado
                    </button>
                  } @else if (ord.status === 'EN_RUTA') {
                    <button
                      type="button"
                      [disabled]="admin.saving()"
                      (click)="admin.manageOwnLogisticsOrder(ord.id, 'ENTREGADO')"
                      class="px-3 py-1.5 text-[11px] font-mono font-bold uppercase rounded bg-emerald-400 text-black hover:bg-emerald-300 transition"
                    >
                      Marcar Entregado
                    </button>
                  } @else {
                    <span class="text-[11px] font-mono text-zinc-400 uppercase">{{ ord.status }}</span>
                  }
                } @else {
                  <span class="text-[11px] font-mono text-zinc-500">Gestionado por plataforma</span>
                }
              </div>
            </div>
          } @empty {
            <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
              No hay pedidos asignados todavía.
            </div>
          }
        </div>
      } @else {
        <div class="grid gap-4 md:grid-cols-3 mb-6">
          <div class="rounded-lg border border-dark-border bg-dark-card p-4">
            <p class="text-[11px] font-mono uppercase text-zinc-400">Ventas Confirmadas</p>
            <p class="mt-1 text-xl font-bold text-white">{{ (summary().grossCents / 100) | price }}</p>
          </div>
          <div class="rounded-lg border border-dark-border bg-dark-card p-4">
            <p class="text-[11px] font-mono uppercase text-zinc-400">Comisión Plataforma</p>
            <p class="mt-1 text-xl font-bold text-zinc-300">{{ (summary().commissionCents / 100) | price }}</p>
            <p class="mt-1 text-[10px] font-mono text-zinc-500">Envío cobrado al cliente: {{ (summary().shippingCents / 100) | price }}</p>
          </div>
          <div class="rounded-lg border border-dark-border bg-dark-card p-4">
            <p class="text-[11px] font-mono uppercase text-zinc-400">Neto a Favor</p>
            <p class="mt-1 text-xl font-bold text-emerald-400">{{ (summary().netCents / 100) | price }}</p>
          </div>
        </div>

        <div class="space-y-3">
          @for (st of admin.settlements(); track st.id) {
            <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4 text-xs font-mono">
              <div>
                <p class="text-white">Corte {{ st.period_start }} → {{ st.period_end }}</p>
                <p class="text-zinc-400">Bruto: {{ (st.gross_cents / 100) | price }} · Comisión: {{ (st.commission_cents / 100) | price }} · Envío cliente: {{ (st.shipping_cents / 100) | price }}</p>
              </div>
              <div class="text-right">
                <p class="text-emerald-400 font-bold">Neto: {{ (st.net_paid_cents / 100) | price }}</p>
                <p class="text-zinc-400">{{ st.status }}</p>
              </div>
            </div>
          } @empty {
            <div class="rounded-lg border border-dashed border-dark-border p-10 text-center text-xs font-mono text-zinc-500">
              Aún no hay liquidaciones registradas.
            </div>
          }
        </div>
      }
    </section>
  `
})
export class StoreAdminComponent {
  readonly admin = inject(StoreAdminService);
  private readonly mediaCompressor = inject(MediaCompressionService);
  private readonly demo = inject(DevDemoService);
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  readonly queryStoreId = input<string | undefined>(undefined, { alias: 'storeId' });

  readonly imagesInput = viewChild<ElementRef<HTMLInputElement>>('imagesInput');
  readonly videoInput = viewChild<ElementRef<HTMLInputElement>>('videoInput');
  readonly csvInput = viewChild<ElementRef<HTMLInputElement>>('csvInput');

  readonly activeTab = signal<AdminTab>('catalog');
  readonly selectedImages = signal<File[]>([]);
  readonly selectedVideo = signal<File | null>(null);
  readonly formError = signal<string | null>(null);
  readonly badgeSavedMsg = signal<string | null>(null);
  readonly csvPreview = signal<CsvImportProductRow[]>([]);
  readonly csvSuccessMsg = signal<string | null>(null);
  readonly storeAccentHex = computed(() => accentHexForPreset(this.admin.storeProfile()?.accentPreset));

  badgeLabelInput = '';
  category: ProductCategory = 'ropa';
  stockType: StockType = 'BAJO_PEDIDO';
  deliveryTime = 'Bajo pedido · 2 a 4 días hábiles';
  name = '';
  description = '';
  priceCop = 120000;
  stock = 1;
  sizesInput = 'S, M, L, XL';
  fitInput = '';
  volumeMl = 100;
  concentration = 'EDP';
  diameterMm = 42;
  materialInput = '';
  waterResistance = '5ATM';

  readonly summary = computed(() => {
    const confirmed = this.admin.orders().filter((o) => o.status !== 'CANCELADO' && o.status !== 'PENDIENTE');
    return confirmed.reduce(
      (acc, o) => ({
        grossCents: acc.grossCents + o.subtotal_cents,
        commissionCents: acc.commissionCents + o.commission_cents,
        shippingCents: acc.shippingCents + o.shipping_fee_cents,
        netCents: acc.netCents + o.net_to_store_cents
      }),
      { grossCents: 0, commissionCents: 0, shippingCents: 0, netCents: 0 }
    );
  });

  constructor() {
    effect(() => {
      const sid = this.queryStoreId();
      void this.admin.loadDashboard(sid);
    });

    effect(() => {
      const profile = this.admin.storeProfile();
      if (profile) {
        this.badgeLabelInput = profile.badgeLabel ?? profile.name;
      }
    });
  }

  selectStockType(type: StockType): void {
    this.stockType = type;
    if (type === 'BAJO_PEDIDO') {
      this.stock = 0;
      if (!this.deliveryTime || this.deliveryTime.includes('inmediata')) {
        this.deliveryTime = 'Bajo pedido · 2 a 4 días hábiles';
      }
    } else {
      if (this.stock <= 0) this.stock = 1;
      if (!this.deliveryTime || this.deliveryTime.includes('Bajo pedido')) {
        this.deliveryTime = 'Entrega inmediata (1 prenda única)';
      }
    }
  }

  async saveBadgeLabel(): Promise<void> {
    this.badgeSavedMsg.set(null);
    await this.admin.updateStoreBadgeLabel(this.badgeLabelInput);
    if (!this.admin.error()) {
      this.badgeSavedMsg.set('✓ Guardada');
      setTimeout(() => this.badgeSavedMsg.set(null), 2000);
    }
  }

  downloadCsvTemplate(): void {
    const csv = [
      'nombre,categoria,precio,imagen_url,disponibilidad,stock,tallas,descripcion,tiempo_entrega',
      'Hoodie Heavyweight Noir,ropa,185000,https://ejemplo.com/hoodie.webp,BAJO_PEDIDO,0,"S, M, L, XL",Algodon 480GSM bajo pedido,Bajo pedido 2 a 4 dias',
      'Chaqueta Unica Stock,ropa,240000,https://ejemplo.com/chaqueta.webp,EN_SITIO,1,M,Prenda unica disponible en casa,Entrega inmediata'
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla-catalogo-itisall.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async onCsvSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    this.csvSuccessMsg.set(null);
    this.formError.set(null);
    if (!file) {
      this.csvPreview.set([]);
      return;
    }

    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        this.formError.set('El archivo CSV debe incluir encabezados y al menos 1 producto.');
        this.csvPreview.set([]);
        return;
      }

      const first = lines[0];
      const delimiter = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ',';
      const headers = splitCsvLine(first, delimiter).map((h) =>
        h
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim()
      );

      const idx = (names: string[]) => headers.findIndex((h) => names.some((n) => h.includes(n)));
      const iName = idx(['nombre', 'producto', 'name']);
      const iPrice = idx(['precio', 'price', 'venta']);
      const iCat = idx(['categoria', 'category']);
      const iImg = idx(['imagen', 'foto', 'image', 'url']);
      const iDisp = idx(['disponib', 'stock_type', 'modalidad', 'tipo']);
      const iStock = idx(['stock', 'cantidad', 'unidades']);
      const iSizes = idx(['talla', 'size']);
      const iDesc = idx(['desc', 'nota']);
      const iTime = idx(['tiempo', 'entrega', 'delivery']);

      if (iName < 0 || iPrice < 0) {
        this.formError.set('El CSV debe tener al menos columnas "nombre" y "precio".');
        this.csvPreview.set([]);
        return;
      }

      const parsed: CsvImportProductRow[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = splitCsvLine(lines[i], delimiter);
        const name = (cols[iName] || '').trim();
        const priceCop = parseCopPrice(cols[iPrice] || '');
        if (!name || priceCop <= 0) continue;

        const dispRaw = (iDisp >= 0 ? cols[iDisp] || '' : '').toUpperCase();
        const rawStock = iStock >= 0 ? Number((cols[iStock] || '').replace(/[^\d]/g, '')) : 0;
        const stockType: StockType =
          dispRaw.includes('SITIO') || dispRaw.includes('STOCK') || (dispRaw === '' && rawStock > 0)
            ? 'EN_SITIO'
            : 'BAJO_PEDIDO';
        const sizesRaw = iSizes >= 0 ? cols[iSizes] || '' : '';
        const sizes = sizesRaw
          .split(/[,/|]/)
          .map((s) => s.trim())
          .filter(Boolean);

        parsed.push({
          name,
          category: normalizeCategory(iCat >= 0 ? cols[iCat] || 'ropa' : 'ropa'),
          priceCop,
          imageUrl: iImg >= 0 ? (cols[iImg] || '').trim() : '',
          stockType,
          stock: stockType === 'BAJO_PEDIDO' ? 0 : Math.max(1, rawStock || 1),
          sizes: sizes.length ? sizes : ['Única'],
          description: iDesc >= 0 ? (cols[iDesc] || '').trim() : '',
          deliveryTime: iTime >= 0 ? (cols[iTime] || '').trim() : ''
        });
      }

      if (!parsed.length) {
        this.formError.set('No se encontraron filas válidas con nombre y precio > 0.');
      }
      this.csvPreview.set(parsed);
    } catch {
      this.formError.set('No se pudo leer el archivo CSV.');
      this.csvPreview.set([]);
    }
  }

  async runCsvImport(): Promise<void> {
    const rows = this.csvPreview();
    if (!rows.length) return;
    this.formError.set(null);
    try {
      const count = await this.admin.importProductsFromRows(rows);
      this.csvPreview.set([]);
      this.csvSuccessMsg.set(`✓ ${count} producto(s) importados correctamente.`);
      const el = this.csvInput()?.nativeElement;
      if (el) el.value = '';
    } catch (err) {
      this.formError.set(err instanceof Error ? err.message : 'Error importando CSV.');
    }
  }

  onStockChange(productId: string, event: Event): void {
    const target = event.target as HTMLInputElement;
    const prod = this.admin.products().find((p) => p.id === productId);
    if (!prod) return;
    const raw = target.value.trim();
    const parsed = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      target.value = String(prod.stock);
      this.formError.set('Stock inválido. Ingresa un número entero igual o mayor a 0.');
      return;
    }
    this.formError.set(null);
    void this.admin.updateStock(prod, parsed);
  }

  onImagesSelected(event: Event): void {
    const files = Array.from((event.target as HTMLInputElement).files ?? []);
    if (files.length > 5) {
      this.formError.set('Máximo 5 fotos por producto.');
      this.selectedImages.set(files.slice(0, 5));
      return;
    }
    this.formError.set(null);
    this.selectedImages.set(files);
  }

  async onVideoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    if (!file) {
      this.selectedVideo.set(null);
      return;
    }
    try {
      await this.mediaCompressor.validateVideoDuration(file, 6);
      this.formError.set(null);
      this.selectedVideo.set(file);
    } catch (err) {
      this.formError.set(err instanceof Error ? err.message : 'No se pudo validar el video.');
      this.selectedVideo.set(null);
      input.value = '';
    }
  }

  async submitProduct(): Promise<void> {
    this.formError.set(null);
    if (!this.name.trim()) {
      this.formError.set('El nombre del producto es obligatorio.');
      return;
    }
    if (!Number.isFinite(this.priceCop) || this.priceCop <= 0) {
      this.formError.set('El precio debe ser mayor a 0.');
      return;
    }
    if (this.stockType === 'EN_SITIO' && (!Number.isFinite(this.stock) || this.stock < 0)) {
      this.formError.set('El stock debe ser 0 o mayor.');
      return;
    }

    const attributes = this.buildAttributes();
    try {
      await this.admin.createProduct({
        category: this.category,
        name: this.name,
        description: this.description,
        priceCop: this.priceCop,
        stock: this.stockType === 'BAJO_PEDIDO' ? 0 : this.stock,
        stockType: this.stockType,
        deliveryTime: this.deliveryTime,
        attributes,
        featured: false,
        images: this.selectedImages(),
        video: this.selectedVideo()
      });
      this.name = '';
      this.description = '';
      this.selectedImages.set([]);
      this.selectedVideo.set(null);
      const imgEl = this.imagesInput()?.nativeElement;
      if (imgEl) imgEl.value = '';
      const vidEl = this.videoInput()?.nativeElement;
      if (vidEl) vidEl.value = '';
    } catch (err) {
      this.formError.set(err instanceof Error ? err.message : 'Error guardando producto.');
    }
  }

  async logout(): Promise<void> {
    this.demo.clearDemoRole();
    await this.supabase.signOut();
    await this.router.navigate(['/']);
  }

  private buildAttributes(): Record<string, unknown> {
    if (this.category === 'ropa' || this.category === 'sneakers') {
      const sizes = this.sizesInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        sizes: sizes.length ? sizes : ['Única'],
        ...(this.fitInput.trim() ? { fit: this.fitInput.trim() } : {})
      };
    }
    if (this.category === 'lociones') {
      return {
        volume_ml: this.volumeMl,
        concentration: this.concentration,
        sizes: [`${this.volumeMl}ml ${this.concentration}`]
      };
    }
    if (this.category === 'relojes') {
      return {
        diameter_mm: this.diameterMm,
        material: this.materialInput.trim() || 'Acero',
        water_resistance: this.waterResistance.trim() || '5ATM',
        sizes: [`${this.diameterMm}mm`]
      };
    }
    return {
      ...(this.fitInput.trim() ? { type: this.fitInput.trim() } : {}),
      ...(this.materialInput.trim() ? { material: this.materialInput.trim() } : {}),
      sizes: ['Única']
    };
  }
}
