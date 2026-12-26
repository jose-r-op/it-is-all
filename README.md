# IT IS ALL — Marketplace Multi-Tienda (Angular 19 + Supabase + WhatsApp + Vercel)

Plataforma e-commerce darkwear (Angular 19 standalone + Signals + Tailwind CSS 3) con catálogo base y tiendas multi-tenant (`/t/:storeSlug`), carrito unificado con identificación y desglose de envío por tienda, despacho por WhatsApp con trazabilidad (`ORD-YYMMDD-XXXXXX`) y paneles administrativos protegidos por RLS.

## Requisitos
- Node.js **18.19+** (probado con `18.20.8`) y npm.
- Proyecto Supabase (Auth + Postgres + Storage).

## 1. Configuración (`environment` y CI)
- Desarrollo local: [src/environments/environment.ts](src/environments/environment.ts) (`production: false`).
- Producción / Vercel / CI: [scripts/set-env.mjs](scripts/set-env.mjs) genera `src/environments/environment.prod.ts` a partir de variables de entorno:

| Variable | Uso |
|---|---|
| `SUPABASE_URL` | URL del proyecto Supabase (obligatoria en CI) |
| `SUPABASE_ANON_KEY` | Publishable / anon key de Supabase (obligatoria en CI) |
| `WHATSAPP_NUMBER` | Número destino para pedidos (solo dígitos con código de país) |
| `FFMPEG_WORKER_URL` | URL opcional del worker FFmpeg para comprimir clips ≤ 6s |

## 2. Base de datos Supabase
1. Ejecuta [supabase/schema.sql](supabase/schema.sql) para el catálogo base (`public.products`) y el bucket `products`.
2. Ejecuta [supabase/migrations/20261224_multitenant_logistics.sql](supabase/migrations/20261224_multitenant_logistics.sql) (idempotente) para crear las tablas multi-tienda (`stores`, `store_users`, `mt_products`, `product_media`, `orders`, `order_items`, `shipments`, `settlements`), políticas RLS/Storage y RPCs transaccionales (`create_pending_orders_batch`, `confirm_order_atomic`, `update_order_status_admin`, `generate_store_settlement`, `set_store_active_cascade`).
3. En Supabase Auth > Users, asigna `app_metadata.role` (`super_admin` o `store_admin` + `store_id`) mediante Admin API / SQL seguro; nunca uses `user_metadata` para permisos.

## 3. Rutas principales
- `/`: Marketplace global (tiendas activas + catálogo base).
- `/t/:storeSlug`: Vitrina con acento curado propio por tienda.
- `/p/:productId`: Detalle de producto con galería y video corto.
- `/login`: Acceso administrativo (incluye vistas demo locales en `ng serve` vía `isDevMode()`).
- `/tienda-admin`: Gestión de catálogo WebP/video, stock, pedidos y estado de cuenta (aislado por `store_id`).
- `/super-admin`: Gestión de tiendas, confirmación atómica de pedidos, logística y liquidaciones.

## 4. Desarrollo, pruebas y worker FFmpeg
```bash
npm install
npm start                  # http://localhost:4200
npm test -- --watch=false  # Pruebas unitarias en ChromeHeadless
npm run build              # Salida en dist/tienda-ropa/browser
```

Para levantar el microservicio opcional de transcodificación de clips (`POST /compress-video`):
```bash
cd infra
docker compose up --build ffmpeg-worker
```
