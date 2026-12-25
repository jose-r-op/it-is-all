import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const isCI = Boolean(process.env.VERCEL || process.env.CF_PAGES || process.env.CI);
const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
const whatsappNumber = (process.env.WHATSAPP_NUMBER || '573003637722').trim();

if (isCI && (!supabaseUrl || !supabaseAnonKey)) {
  console.error(
    'ERROR: Faltan SUPABASE_URL o SUPABASE_ANON_KEY en el entorno CI. Build abortado para evitar Modo Demo.'
  );
  process.exit(1);
}

const targetPath = resolve('src/environments/environment.prod.ts');
const content = `// Archivo autogenerado por scripts/set-env.mjs — NO editar ni commitear
export const environment = {
  production: true,
  supabaseUrl: '${supabaseUrl}',
  supabaseAnonKey: '${supabaseAnonKey}',
  whatsappNumber: '${whatsappNumber}'
};
`;

writeFileSync(targetPath, content, 'utf8');
console.log('Generated src/environments/environment.prod.ts');
