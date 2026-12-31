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
import { ProductCategory, StockType, accentHexForPreset, extractSupabaseError } from '../../core/models/store.model';
import { PricePipe } from '../../core/pipes/price.pipe';
import { MediaCompressionService } from '../../core/services/media-compression.service';
import { CsvImportProductRow, StoreAdminService } from '../../core/services/store-admin.service';
import { SupabaseService } from '../../core/services/supabase.service';

type AdminTab = 'catalog' | 'orders' | 'finance';
type FinancePeriod = 'all' | '7d' | '30d' | 'month';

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
    <section [class]="embedded() ? 'text-zinc-100' : 'min-h-screen bg-dark-deep text-zinc-100 p-4 sm:p-6 max-w-6xl mx-auto'">
      @if (!embedded()) {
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
      }

      <!-- Tabs + Acción destacada de Importación Excel / Google Sheets -->
      <nav class="flex flex-wrap items-center justify-between gap-3 mb-6 border-b border-dark-border pb-3">
        <div class="flex flex-wrap gap-2">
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
        </div>

        <button
          type="button"
          (click)="openImportPanel()"
          class="inline-flex items-center gap-2 px-4 py-2 text-xs font-mono font-bold uppercase tracking-wider rounded border transition"
          [class]="importPanelOpen() && activeTab() === 'catalog' ? 'bg-emerald-400 text-black border-emerald-400' : 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
          </svg>
          <span>Importar Excel / Sheets (.csv)</span>
        </button>
      </nav>

      @if (admin.error()) {
        <div class="mb-6 rounded border border-crimson/40 bg-crimson/10 p-3 text-xs font-mono text-crimson">
          {{ admin.error() }}
        </div>
      }

      @if (formError()) {
        <div class="mb-6 rounded border border-crimson/40 bg-crimson/10 p-3 text-xs font-mono text-crimson" role="alert">
          {{ formError() }}
        </div>
      }

      @if (productSuccessMsg()) {
        <div class="mb-6 rounded border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-mono text-emerald-300">
          {{ productSuccessMsg() }}
        </div>
      }

      @if (activeTab() === 'catalog') {
        <!-- Panel destacado de Importación Masiva Excel / Google Sheets (.csv) -->
        @if (importPanelOpen()) {
          <div class="mb-6 rounded-xl border border-emerald-400/40 bg-emerald-500/5 p-5 space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p class="text-xs font-mono font-bold uppercase tracking-wider text-emerald-300">
                  Importación Masiva desde Excel / Google Sheets (.csv)
                </p>
                <p class="text-xs text-zinc-300 mt-1 leading-relaxed">
                  En tu Google Sheet o Excel usa <strong>Archivo → Descargar → Valores separados por comas (.csv)</strong>.
                  Columnas soportadas: <code class="text-zinc-100">nombre, categoria, precio, imagen_url, disponibilidad, stock, tallas, descripcion, tiempo_entrega</code>.
                </p>
              </div>
              <button
                type="button"
                (click)="importPanelOpen.set(false)"
                aria-label="Cerrar panel de importación"
                class="rounded px-2.5 py-1 text-xs font-mono text-zinc-400 hover:bg-white/10 hover:text-white transition"
              >
                ✕
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <label class="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-400 px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider text-black hover:bg-emerald-300 transition">
                <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 16.5V9.75m0 0 3 3m-3-3-3 3M6.75 19.5a4.5 4.5 0 0 1-1.41-8.775 5.25 5.25 0 0 1 10.233-2.33 3 3 0 0 1 3.758 3.848A3.752 3.752 0 0 1 18 19.5H6.75Z" />
                </svg>
                <span>Seleccionar archivo .CSV</span>
                <input
                  #csvInput
                  type="file"
                  accept=".csv,.tsv,text/csv"
                  (change)="onCsvSelected($event)"
                  class="sr-only"
                />
              </label>

              <button
                type="button"
                (click)="downloadCsvTemplate()"
                class="px-4 py-2.5 rounded-lg border border-white/20 bg-dark-card text-xs font-mono uppercase text-zinc-200 hover:border-white/50 hover:text-white transition"
              >
                Descargar plantilla CSV
              </button>
            </div>

            @if (csvPreview().length) {
              <div class="rounded-lg border border-emerald-500/40 bg-dark-card p-4 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <p class="text-xs font-mono font-bold text-emerald-300">
                    ✓ {{ csvPreview().length }} prenda(s) lista(s) para subir a {{ admin.storeProfile()?.name || 'tu tienda' }}
                  </p>
                  <button
                    type="button"
                    [disabled]="admin.saving()"
                    (click)="runCsvImport()"
                    class="px-5 py-2 rounded-lg bg-emerald-400 text-black text-xs font-mono font-bold uppercase tracking-wider hover:bg-emerald-300 disabled:opacity-50 transition"
                  >
                    {{ admin.saving() ? 'Importando...' : 'Importar ' + csvPreview().length + ' prenda(s) ahora' }}
                  </button>
                </div>

                <div class="max-h-48 overflow-y-auto divide-y divide-dark-border rounded border border-dark-border bg-dark-surface text-xs font-mono">
                  @for (row of csvPreview().slice(0, 8); track $index) {
                    <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span class="text-white truncate">{{ row.name }} <span class="text-zinc-500">({{ row.category }})</span></span>
                      <span class="text-zinc-300">
                        {{ row.priceCop | price }} ·
                        <span [class]="row.stockType === 'BAJO_PEDIDO' ? 'text-amber-300' : 'text-emerald-300'">
                          {{ row.stockType === 'BAJO_PEDIDO' ? 'Bajo pedido' : 'En stock (' + row.stock + ')' }}
                        </span>
                      </span>
                    </div>
                  }
                  @if (csvPreview().length > 8) {
                    <div class="px-3 py-1.5 text-[11px] text-zinc-400">
                      + {{ csvPreview().length - 8 }} prenda(s) adicionales...
                    </div>
                  }
                </div>
              </div>
            }

            @if (csvSuccessMsg()) {
              <p class="text-xs font-mono font-bold text-emerald-400">{{ csvSuccessMsg() }}</p>
            }
          </div>
        }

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
        <!-- Selector de periodo para estadísticas -->
        <div class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dark-border bg-dark-card p-4">
          <div>
            <p class="text-xs font-mono uppercase tracking-wider text-white">Estado de Cuenta &amp; Estadísticas de Ganancia</p>
            <p class="text-[11px] text-zinc-400 mt-0.5">
              Comparativa en tiempo real entre la ganancia neta de la tienda y la ganancia de la plataforma.
            </p>
          </div>
          <div class="flex flex-wrap gap-1.5" role="group" aria-label="Periodo de estadísticas">
            @for (p of financePeriods; track p.value) {
              <button
                type="button"
                (click)="financePeriod.set(p.value)"
                class="px-2.5 py-1 text-[11px] font-mono uppercase rounded border transition"
                [class]="financePeriod() === p.value ? 'bg-white text-black border-white font-bold' : 'bg-dark-surface text-zinc-400 border-dark-border hover:text-white'"
              >
                {{ p.label }}
              </button>
            }
          </div>
        </div>

        <!-- KPIs principales -->
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
          <div class="rounded-lg border border-dark-border bg-dark-card p-4 space-y-1">
            <p class="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Ventas Confirmadas</p>
            <p class="text-xl font-mono font-bold text-white">{{ (financeStats().grossCents / 100) | price }}</p>
            <p class="text-[11px] font-mono text-zinc-400">
              {{ financeStats().confirmedCount }} venta(s) · Ticket prom: {{ (financeStats().avgTicketCents / 100) | price }}
            </p>
          </div>

          <div class="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <p class="text-[10px] font-mono uppercase tracking-wider text-emerald-300">Ganancia Tienda (Neto)</p>
              <span class="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-emerald-300">
                {{ financeStats().storeSharePct }}%
              </span>
            </div>
            <p class="text-xl font-mono font-bold text-emerald-400">{{ (financeStats().storeNetCents / 100) | price }}</p>
            <p class="text-[11px] font-mono text-zinc-400">
              @if (admin.storeProfile()?.isOwnStore) {
                Tienda oficial propia (0% comisión)
              } @else {
                Transferido: {{ (financeStats().paidSettlementsCents / 100) | price }} · Pend: {{ (financeStats().pendingBalanceCents / 100) | price }}
              }
            </p>
          </div>

          <div class="rounded-lg border border-crimson/35 bg-crimson/5 p-4 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <p class="text-[10px] font-mono uppercase tracking-wider text-crimson">Mi Ganancia (Plataforma)</p>
              <span class="rounded bg-crimson/20 px-1.5 py-0.5 text-[10px] font-mono font-bold text-crimson">
                {{ financeStats().platformSharePct }}%
              </span>
            </div>
            <p class="text-xl font-mono font-bold text-white">{{ (financeStats().platformTotalCents / 100) | price }}</p>
            <p class="text-[11px] font-mono text-zinc-400">
              Comisión: {{ (financeStats().commissionCents / 100) | price }} · Envío propio: {{ (financeStats().ownLogisticsShippingCents / 100) | price }}
            </p>
          </div>

          <div class="rounded-lg border border-dark-border bg-dark-card p-4 space-y-1">
            <p class="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Efectividad &amp; Envíos</p>
            <p class="text-xl font-mono font-bold text-white">{{ financeStats().deliveryRatePct }}% entregados</p>
            <p class="text-[11px] font-mono text-zinc-400">
              {{ financeStats().deliveredCount }} ent. · {{ financeStats().inProgressCount }} en curso · {{ financeStats().cancelledCount }} canc.
            </p>
          </div>
        </div>

        <!-- Gráficos estadísticos ligeros (CSS + barra apilada + tendencia diaria) -->
        <div class="grid gap-6 lg:grid-cols-12 mb-6">
          <!-- Reparto de cada venta -->
          <div class="lg:col-span-5 rounded-lg border border-dark-border bg-dark-card p-5 space-y-4">
            <div>
              <h3 class="text-xs font-mono uppercase tracking-wider text-white">Reparto de Ingresos Totales</h3>
              <p class="text-[11px] text-zinc-400 mt-0.5">
                Total recaudado (productos + envío cliente): <strong class="text-white">{{ (financeStats().totalCollectedCents / 100) | price }}</strong>
              </p>
            </div>

            <!-- Barra apilada proporcional -->
            <div class="h-4 w-full overflow-hidden rounded-full bg-dark-surface border border-dark-border flex">
              <div
                class="h-full bg-emerald-400 transition-all duration-300"
                [style.width.%]="financeStats().barStorePct"
                [attr.title]="'Ganancia Tienda: ' + financeStats().barStorePct + '%'"
              ></div>
              <div
                class="h-full bg-[#ff2a4b] transition-all duration-300"
                [style.width.%]="financeStats().barCommissionPct"
                [attr.title]="'Comisión Plataforma: ' + financeStats().barCommissionPct + '%'"
              ></div>
              <div
                class="h-full bg-sky-400 transition-all duration-300"
                [style.width.%]="financeStats().barOwnShippingPct"
                [attr.title]="'Envío Logística Propia: ' + financeStats().barOwnShippingPct + '%'"
              ></div>
              <div
                class="h-full bg-purple-400 transition-all duration-300"
                [style.width.%]="financeStats().barStoreShippingPct"
                [attr.title]="'Envío Logística Tienda: ' + financeStats().barStoreShippingPct + '%'"
              ></div>
            </div>

            <!-- Leyenda detallada -->
            <div class="space-y-2 text-xs font-mono">
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-2 text-zinc-300">
                  <span class="h-2.5 w-2.5 rounded-sm bg-emerald-400"></span>
                  Ganancia neta tienda ({{ financeStats().barStorePct }}%)
                </span>
                <span class="font-bold text-emerald-400">{{ (financeStats().storeNetCents / 100) | price }}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-2 text-zinc-300">
                  <span class="h-2.5 w-2.5 rounded-sm bg-[#ff2a4b]"></span>
                  Comisión plataforma ({{ financeStats().barCommissionPct }}%)
                </span>
                <span class="font-bold text-white">{{ (financeStats().commissionCents / 100) | price }}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-2 text-zinc-300">
                  <span class="h-2.5 w-2.5 rounded-sm bg-sky-400"></span>
                  Envíos logística propia ({{ financeStats().barOwnShippingPct }}%)
                </span>
                <span class="font-bold text-sky-300">{{ (financeStats().ownLogisticsShippingCents / 100) | price }}</span>
              </div>
              @if (financeStats().storeLogisticsShippingCents > 0) {
                <div class="flex items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-2 text-zinc-300">
                    <span class="h-2.5 w-2.5 rounded-sm bg-purple-400"></span>
                    Envíos logística tienda ({{ financeStats().barStoreShippingPct }}%)
                  </span>
                  <span class="font-bold text-purple-300">{{ (financeStats().storeLogisticsShippingCents / 100) | price }}</span>
                </div>
              }
            </div>

            <!-- Estado de cobro -->
            <div class="border-t border-dark-border pt-3 space-y-1.5">
              <div class="flex items-center justify-between text-[11px] font-mono">
                <span class="text-zinc-400">Progreso de liquidaciones pagadas</span>
                <span class="text-white">{{ financeStats().settledPct }}%</span>
              </div>
              <div class="h-2 w-full overflow-hidden rounded-full bg-dark-surface">
                <div class="h-full bg-emerald-400 transition-all" [style.width.%]="financeStats().settledPct"></div>
              </div>
              <p class="text-[10px] font-mono text-zinc-500">
                Envío total cobrado al cliente: {{ (financeStats().shippingCents / 100) | price }} · Pendientes sin confirmar: {{ financeStats().pendingOrdersCount }}
              </p>
            </div>
          </div>

          <!-- Tendencia diaria comparativa (últimos 7 días con actividad) -->
          <div class="lg:col-span-7 rounded-lg border border-dark-border bg-dark-card p-5 flex flex-col justify-between space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-xs font-mono uppercase tracking-wider text-white">Evolución Diaria: Tienda vs. Plataforma</h3>
                <p class="text-[11px] text-zinc-400 mt-0.5">Comparación de ganancia neta por fecha de venta confirmada</p>
              </div>
              <div class="flex items-center gap-3 text-[10px] font-mono text-zinc-400">
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-emerald-400"></span> Tienda</span>
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-[#ff2a4b]"></span> Plataforma</span>
              </div>
            </div>

            @if (dailyProfitBars().length > 0) {
              <div class="grid grid-cols-7 gap-2 items-end h-44 pt-4 border-b border-dark-border pb-2">
                @for (day of dailyProfitBars(); track day.key) {
                  <div class="flex flex-col items-center gap-1.5 h-full justify-end">
                    <div class="flex items-end gap-1 h-32 w-full justify-center">
                      <div
                        class="w-3 sm:w-4 rounded-t bg-emerald-400/90 hover:bg-emerald-300 transition-all"
                        [style.height.%]="day.storeHeightPct"
                        [attr.title]="day.label + ' · Tienda: $' + (day.storeNetCents / 100).toLocaleString('es-CO')"
                      ></div>
                      <div
                        class="w-3 sm:w-4 rounded-t bg-[#ff2a4b]/90 hover:bg-[#ff4d6a] transition-all"
                        [style.height.%]="day.platformHeightPct"
                        [attr.title]="day.label + ' · Plataforma: $' + (day.platformCents / 100).toLocaleString('es-CO')"
                      ></div>
                    </div>
                    <span class="text-[10px] font-mono text-zinc-400">{{ day.label }}</span>
                  </div>
                }
              </div>
            } @else {
              <div class="h-40 rounded border border-dashed border-dark-border flex items-center justify-center text-xs font-mono text-zinc-500 text-center px-4">
                Cuando confirmes ventas en este periodo verás aquí la gráfica comparativa diaria de ganancias.
              </div>
            }

            <div class="grid grid-cols-3 gap-2 text-center font-mono">
              <div class="rounded bg-dark-surface border border-dark-border p-2">
                <p class="text-[10px] text-zinc-500 uppercase">En proceso</p>
                <p class="text-xs font-bold text-sky-300 mt-0.5">{{ (financeStats().inProgressGrossCents / 100) | price }}</p>
              </div>
              <div class="rounded bg-dark-surface border border-dark-border p-2">
                <p class="text-[10px] text-zinc-500 uppercase">Entregado</p>
                <p class="text-xs font-bold text-emerald-400 mt-0.5">{{ (financeStats().deliveredGrossCents / 100) | price }}</p>
              </div>
              <div class="rounded bg-dark-surface border border-dark-border p-2">
                <p class="text-[10px] text-zinc-500 uppercase">Sin confirmar</p>
                <p class="text-xs font-bold text-amber-300 mt-0.5">{{ (financeStats().pendingGrossCents / 100) | price }}</p>
              </div>
            </div>
          </div>
        </div>

        <!-- Historial de Liquidaciones -->
        <div class="space-y-3">
          <h3 class="text-xs font-mono uppercase tracking-wider text-zinc-300">Historial de Cortes &amp; Liquidaciones</h3>
          @for (st of admin.settlements(); track st.id) {
            <div class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dark-border bg-dark-card p-4 text-xs font-mono">
              <div>
                <p class="text-white font-bold">Corte {{ st.period_start }} → {{ st.period_end }}</p>
                <p class="text-zinc-400">Bruto: {{ (st.gross_cents / 100) | price }} · Comisión plataforma: {{ (st.commission_cents / 100) | price }} · Envío cliente: {{ (st.shipping_cents / 100) | price }}</p>
              </div>
              <div class="text-right space-y-1">
                <p class="text-emerald-400 font-bold">Neto tienda: {{ (st.net_paid_cents / 100) | price }}</p>
                <span
                  class="inline-block rounded border px-2 py-0.5 text-[10px] uppercase"
                  [class]="st.status === 'PAGADO' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-amber-400/40 bg-amber-500/10 text-amber-300'"
                >
                  {{ st.status }}
                </span>
              </div>
            </div>
          } @empty {
            <div class="rounded-lg border border-dashed border-dark-border p-8 text-center text-xs font-mono text-zinc-500">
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
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  readonly queryStoreId = input<string | undefined>(undefined, { alias: 'storeId' });
  readonly embedded = input<boolean>(false);

  readonly imagesInput = viewChild<ElementRef<HTMLInputElement>>('imagesInput');
  readonly videoInput = viewChild<ElementRef<HTMLInputElement>>('videoInput');
  readonly csvInput = viewChild<ElementRef<HTMLInputElement>>('csvInput');

  readonly activeTab = signal<AdminTab>('catalog');
  readonly importPanelOpen = signal(false);
  readonly financePeriod = signal<FinancePeriod>('all');
  readonly financePeriods: ReadonlyArray<{ value: FinancePeriod; label: string }> = [
    { value: 'all', label: 'Todo' },
    { value: '7d', label: '7 días' },
    { value: '30d', label: '30 días' },
    { value: 'month', label: 'Este mes' }
  ];
  readonly selectedImages = signal<File[]>([]);
  readonly selectedVideo = signal<File | null>(null);
  readonly formError = signal<string | null>(null);
  readonly productSuccessMsg = signal<string | null>(null);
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

  readonly filteredFinanceOrders = computed(() => {
    const period = this.financePeriod();
    const list = this.admin.orders();
    if (period === 'all') return list;
    const now = Date.now();
    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const cutoff =
      period === '7d' ? now - 7 * 86400000 : period === '30d' ? now - 30 * 86400000 : startOfMonth;
    return list.filter((o) => {
      const ts = Date.parse(o.created_at);
      return Number.isFinite(ts) ? ts >= cutoff : true;
    });
  });

  readonly financeStats = computed(() => {
    const orders = this.filteredFinanceOrders();
    let grossCents = 0;
    let commissionCents = 0;
    let shippingCents = 0;
    let ownLogisticsShippingCents = 0;
    let storeLogisticsShippingCents = 0;
    let storeNetCents = 0;
    let confirmedCount = 0;
    let deliveredCount = 0;
    let inProgressCount = 0;
    let cancelledCount = 0;
    let pendingOrdersCount = 0;
    let deliveredGrossCents = 0;
    let inProgressGrossCents = 0;
    let pendingGrossCents = 0;

    for (const o of orders) {
      if (o.status === 'PENDIENTE') {
        pendingOrdersCount++;
        pendingGrossCents += o.subtotal_cents;
        continue;
      }
      if (o.status === 'CANCELADO') {
        cancelledCount++;
        continue;
      }

      confirmedCount++;
      grossCents += o.subtotal_cents;
      commissionCents += o.commission_cents;
      shippingCents += o.shipping_fee_cents;
      storeNetCents += o.net_to_store_cents;

      if (o.logistics_mode === 'LOGISTICA_TIENDA') {
        storeLogisticsShippingCents += o.shipping_fee_cents;
      } else {
        ownLogisticsShippingCents += o.shipping_fee_cents;
      }

      if (o.status === 'ENTREGADO') {
        deliveredCount++;
        deliveredGrossCents += o.subtotal_cents;
      } else {
        inProgressCount++;
        inProgressGrossCents += o.subtotal_cents;
      }
    }

    const platformTotalCents = commissionCents + ownLogisticsShippingCents;
    const totalCollectedCents = grossCents + shippingCents;
    const avgTicketCents = confirmedCount > 0 ? Math.round(grossCents / confirmedCount) : 0;
    const deliveryRatePct = confirmedCount > 0 ? Math.round((deliveredCount / confirmedCount) * 100) : 0;
    const storeSharePct = grossCents > 0 ? Math.round((storeNetCents / grossCents) * 100) : 0;
    const platformSharePct =
      totalCollectedCents > 0 ? Math.round((platformTotalCents / totalCollectedCents) * 100) : 0;

    const barStorePct = totalCollectedCents > 0 ? Math.round((storeNetCents / totalCollectedCents) * 100) : 0;
    const barCommissionPct = totalCollectedCents > 0 ? Math.round((commissionCents / totalCollectedCents) * 100) : 0;
    const barStoreShippingPct =
      totalCollectedCents > 0 && storeLogisticsShippingCents > 0
        ? Math.round((storeLogisticsShippingCents / totalCollectedCents) * 100)
        : 0;
    const barOwnShippingPct =
      totalCollectedCents > 0 && ownLogisticsShippingCents > 0
        ? Math.max(0, 100 - barStorePct - barCommissionPct - barStoreShippingPct)
        : 0;

    const paidSettlementsCents = this.admin
      .settlements()
      .filter((s) => s.status === 'PAGADO')
      .reduce((sum, s) => sum + s.net_paid_cents, 0);
    const pendingBalanceCents = Math.max(0, storeNetCents - paidSettlementsCents);
    const settledPct =
      storeNetCents > 0 ? Math.min(100, Math.round((paidSettlementsCents / storeNetCents) * 100)) : 0;

    return {
      grossCents,
      commissionCents,
      shippingCents,
      ownLogisticsShippingCents,
      storeLogisticsShippingCents,
      storeNetCents,
      platformTotalCents,
      totalCollectedCents,
      avgTicketCents,
      confirmedCount,
      deliveredCount,
      inProgressCount,
      cancelledCount,
      pendingOrdersCount,
      deliveredGrossCents,
      inProgressGrossCents,
      pendingGrossCents,
      deliveryRatePct,
      storeSharePct,
      platformSharePct,
      barStorePct,
      barCommissionPct,
      barOwnShippingPct,
      barStoreShippingPct,
      paidSettlementsCents,
      pendingBalanceCents,
      settledPct
    };
  });

  readonly dailyProfitBars = computed(() => {
    const confirmed = this.filteredFinanceOrders().filter(
      (o) => o.status !== 'PENDIENTE' && o.status !== 'CANCELADO'
    );
    if (!confirmed.length) return [];

    const byDay = new Map<string, { label: string; storeNetCents: number; platformCents: number }>();
    for (const o of confirmed) {
      const key = (o.created_at || '').slice(0, 10) || 'sin-fecha';
      const label = key.length === 10 ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : key;
      const cur = byDay.get(key) ?? { label, storeNetCents: 0, platformCents: 0 };
      cur.storeNetCents += o.net_to_store_cents;
      cur.platformCents +=
        o.commission_cents + (o.logistics_mode === 'LOGISTICA_TIENDA' ? 0 : o.shipping_fee_cents);
      byDay.set(key, cur);
    }

    const last7 = Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7);
    const maxVal = Math.max(1, ...last7.flatMap(([, v]) => [v.storeNetCents, v.platformCents]));

    return last7.map(([key, v]) => ({
      key,
      label: v.label,
      storeNetCents: v.storeNetCents,
      platformCents: v.platformCents,
      storeHeightPct: v.storeNetCents > 0 ? Math.max(8, Math.round((v.storeNetCents / maxVal) * 100)) : 2,
      platformHeightPct: v.platformCents > 0 ? Math.max(8, Math.round((v.platformCents / maxVal) * 100)) : 2
    }));
  });

  readonly summary = computed(() => ({
    grossCents: this.financeStats().grossCents,
    commissionCents: this.financeStats().commissionCents,
    shippingCents: this.financeStats().shippingCents,
    netCents: this.financeStats().storeNetCents
  }));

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

  openImportPanel(): void {
    this.activeTab.set('catalog');
    this.importPanelOpen.update((v) => !v);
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
      this.formError.set(extractSupabaseError(err, 'Error importando CSV.'));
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
    this.productSuccessMsg.set(null);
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

    const publishedName = this.name.trim();
    const attributes = this.buildAttributes();
    try {
      await this.admin.createProduct({
        category: this.category,
        name: publishedName,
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
      this.productSuccessMsg.set(`✓ Prenda "${publishedName}" publicada en el catálogo.`);
    } catch (err) {
      this.formError.set(extractSupabaseError(err, 'Error guardando producto.'));
    }
  }

  async logout(): Promise<void> {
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
