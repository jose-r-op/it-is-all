import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const isCI = Boolean(process.env.VERCEL || process.env.CF_PAGES || process.env.CI);
const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
const whatsappNumber = (process.env.WHATSAPP_NUMBER || '573003637722').trim();
const ffmpegWorkerUrl = (process.env.FFMPEG_WORKER_URL || '').trim();

if (isCI && (!supabaseUrl || !supabaseAnonKey)) {
  console.error(
    'ERROR: Faltan SUPABASE_URL o SUPABASE_ANON_KEY en el entorno CI. Build abortado para evitar Modo Demo.'
  );
  process.exit(1);
}

const effectiveUrl = supabaseUrl || 'https://jqzhqoutbgcttmbyklan.supabase.co';
const effectiveKey = supabaseAnonKey || 'sb_publishable_gf9CLCmQ638lYICve2sz-A_jqIn1oQl';

const targetPath = resolve('src/environments/environment.prod.ts');
const content = `// Archivo autogenerado por scripts/set-env.mjs — NO editar ni commitear
export const environment = {
  production: true,
  storeName: 'IT IS ALL',
  storeTagline: 'Streetwear sombrío, confección pesada y estética sin etiquetas.',
  whatsappNumber: ${JSON.stringify(whatsappNumber)},
  currencyCode: 'COP',
  locale: 'es-CO',
  paymentMethods: [
    'Transferencia Bancolombia / Nequi / Daviplata',
    'Efectivo Contraentrega (Pago al recibir)',
    'Tarjeta Débito/Crédito (Link Wompi / MercadoPago)'
  ],
  supabaseUrl: ${JSON.stringify(effectiveUrl)},
  supabaseAnonKey: ${JSON.stringify(effectiveKey)},
  ffmpegWorkerUrl: ${JSON.stringify(ffmpegWorkerUrl)}
};
`;

writeFileSync(targetPath, content, 'utf8');
console.log('Generated src/environments/environment.prod.ts');
