import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.PORT || 8787);
const MAX_SECONDS = Number(process.env.MAX_VIDEO_SECONDS || 6);
const MAX_INPUT_BYTES = Number(process.env.MAX_INPUT_BYTES || 26_214_400); // 25 MB
const MAX_OUTPUT_BYTES = Number(process.env.MAX_OUTPUT_BYTES || 1_572_864); // 1.5 MB
const FFMPEG_TIMEOUT_MS = Number(process.env.FFMPEG_TIMEOUT_MS || 30_000);
const ALLOWED_ORIGIN = (process.env.ALLOWED_ORIGIN || '*').trim();
const WORKER_TOKEN = (process.env.WORKER_TOKEN || '').trim();

const MIME_TO_EXT = new Map([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/quicktime', '.mov']
]);

function setCorsHeaders(res, reqOrigin) {
  const allowOrigin =
    ALLOWED_ORIGIN === '*'
      ? '*'
      : ALLOWED_ORIGIN.split(',')
          .map((o) => o.trim())
          .includes(reqOrigin || '')
        ? reqOrigin
        : '';
  if (allowOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readRequestBodyWithLimit(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      reject(Object.assign(new Error(`El video supera el límite de entrada (${maxBytes} bytes).`), { statusCode: 413 }));
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        fail(Object.assign(new Error(`El video supera el límite de entrada (${maxBytes} bytes).`), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => fail(err));
  });
}

/**
 * Transcodifica clips <= MAX_SECONDS a MP4 720p con faststart y tamaño acotado.
 */
function transcodeWithFfmpeg(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-i',
      inputPath,
      '-t',
      String(MAX_SECONDS),
      '-vf',
      "scale='min(720,iw)':-2",
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '28',
      '-maxrate',
      '1400k',
      '-bufsize',
      '2800k',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      outputPath
    ];

    const proc = spawn('ffmpeg', args);
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill('SIGKILL');
      reject(Object.assign(new Error('Tiempo de espera agotado al transcodificar el video.'), { statusCode: 504 }));
    }, FFMPEG_TIMEOUT_MS);

    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-1000);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-300)}`));
    });
  });
}

const server = createServer(async (req, res) => {
  setCorsHeaders(res, req.headers.origin);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', 'http://localhost').pathname;
  } catch {
    sendJson(res, 400, { error: 'URL inválida.' });
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    sendJson(res, 200, { ok: true, maxSeconds: MAX_SECONDS, maxOutputBytes: MAX_OUTPUT_BYTES });
    return;
  }

  if (req.method !== 'POST' || pathname !== '/compress-video') {
    sendJson(res, 404, { error: 'Ruta no encontrada.' });
    return;
  }

  if (WORKER_TOKEN) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${WORKER_TOKEN}`) {
      sendJson(res, 401, { error: 'No autorizado.' });
      return;
    }
  }

  const contentType = String(req.headers['content-type'] || 'video/mp4').split(';')[0].trim().toLowerCase();
  const ext = MIME_TO_EXT.get(contentType) || '.mp4';

  const workDir = await mkdtemp(join(tmpdir(), 'clip-'));
  try {
    const inputBuffer = await readRequestBodyWithLimit(req, MAX_INPUT_BYTES);
    if (!inputBuffer.length) {
      sendJson(res, 400, { error: 'El cuerpo de la petición está vacío.' });
      return;
    }

    const inPath = join(workDir, `input${ext}`);
    const outPath = join(workDir, 'output.mp4');

    await writeFile(inPath, inputBuffer);
    await transcodeWithFfmpeg(inPath, outPath);

    const info = await stat(outPath);
    if (info.size > MAX_OUTPUT_BYTES) {
      sendJson(res, 413, {
        error: `Video supera ${(MAX_OUTPUT_BYTES / 1_048_576).toFixed(2)} MB tras compresión.`
      });
      return;
    }

    const optimized = await readFile(outPath);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(optimized.length),
      'Cache-Control': 'no-store'
    });
    res.end(optimized);
  } catch (err) {
    const statusCode = err && typeof err === 'object' && 'statusCode' in err ? Number(err.statusCode) : 500;
    sendJson(res, statusCode, { error: err instanceof Error ? err.message : 'Error procesando video.' });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

server.requestTimeout = FFMPEG_TIMEOUT_MS + 10_000;
server.listen(PORT, () => console.log(`FFmpeg worker escuchando en :${PORT}`));
