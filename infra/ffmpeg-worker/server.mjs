import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.PORT || 8787);
const MAX_SECONDS = Number(process.env.MAX_VIDEO_SECONDS || 6);

/**
 * Worker ligero para transcodificar clips <= 6s a MP4 720p < 1.5 MB con faststart.
 * Recibe un multipart/raw video en POST /compress-video y retorna el MP4 optimizado.
 */
function transcodeWithFfmpeg(inputPath: string, outputPath: string): Promise<void> {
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
    proc.stderr.on('data', (chunk) => (stderr += chunk.toString()));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-300)}`));
    });
  });
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method !== 'POST' || req.url !== '/compress-video') {
    res.writeHead(404);
    res.end();
    return;
  }

  const workDir = await mkdtemp(join(tmpdir(), 'clip-'));
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const inputBuffer = Buffer.concat(chunks);
    const inPath = join(workDir, 'input.mp4');
    const outPath = join(workDir, 'output.mp4');

    await writeFile(inPath, inputBuffer);
    await transcodeWithFfmpeg(inPath, outPath);

    const info = await stat(outPath);
    if (info.size > 1_572_864) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Video supera 1.5 MB tras compresión.' }));
      return;
    }

    const optimized = await readFile(outPath);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    res.end(optimized);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Error procesando video' }));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

server.listen(PORT, () => console.log(`FFmpeg worker escuchando en :${PORT}`));
