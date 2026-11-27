'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { UserError } = require('../util/errors');

const execFileAsync = promisify(execFile);
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com', 'm.tiktok.com']);
const MAX_BINARIO_BYTES = 100 * 1024 * 1024;

function ehSubdominio(host, base) {
  return host === base || host.endsWith(`.${base}`);
}

function reconhecerLinkSocial(texto) {
  let url;
  try { url = new URL(texto); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.toLowerCase();
  return [...HOSTS].some((permitido) => ehSubdominio(host, permitido));
}

function assetLinux() {
  if (process.platform !== 'linux') throw new UserError('A extração de TikTok/YouTube está configurada para a hospedagem Linux da Shard Cloud.');
  if (process.arch === 'x64') return 'yt-dlp_linux';
  if (process.arch === 'arm64') return 'yt-dlp_linux_aarch64';
  throw new UserError(`Arquitetura não suportada para yt-dlp: ${process.arch}.`);
}

function baixarBinario(urlTexto, destino, redirecionamentos = 0) {
  return new Promise((resolve, reject) => {
    if (redirecionamentos > 5) return reject(new Error('Redirecionamentos demais ao baixar yt-dlp.'));
    const url = new URL(urlTexto);
    if (url.protocol !== 'https:' || !['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].some((h) => ehSubdominio(url.hostname, h))) {
      return reject(new Error('Destino inesperado ao baixar yt-dlp.'));
    }
    const req = https.get(url, { headers: { 'User-Agent': 'TotoroBot/2.1' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return baixarBinario(new URL(res.headers.location, url).toString(), destino, redirecionamentos + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`GitHub respondeu HTTP ${res.statusCode} ao baixar yt-dlp.`));
      }
      const declarado = Number(res.headers['content-length']);
      if (Number.isFinite(declarado) && declarado > MAX_BINARIO_BYTES) {
        res.resume();
        return reject(new Error('Binário yt-dlp maior que o esperado.'));
      }
      let total = 0;
      const out = fs.createWriteStream(destino, { mode: 0o700 });
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_BINARIO_BYTES) req.destroy(new Error('Binário yt-dlp maior que o esperado.'));
      });
      out.on('error', reject);
      res.on('error', reject);
      out.on('finish', () => resolve());
      res.pipe(out);
    });
    req.setTimeout(60_000, () => req.destroy(new Error('Tempo esgotado ao baixar yt-dlp.')));
    req.on('error', reject);
  });
}

async function obterBinario(caminhoPreferido) {
  const binario = caminhoPreferido || path.join(process.env.DATA_DIR || path.resolve('data'), 'bin', 'yt-dlp');
  try {
    await fs.promises.access(binario, fs.constants.X_OK);
    return binario;
  } catch { /* instala sob demanda */ }

  const dir = path.dirname(binario);
  await fs.promises.mkdir(dir, { recursive: true });
  const temporario = `${binario}.${process.pid}.download`;
  const asset = assetLinux();
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  try {
    await baixarBinario(url, temporario);
    await fs.promises.chmod(temporario, 0o700);
    await execFileAsync(temporario, ['--version'], { timeout: 15_000, maxBuffer: 1024 * 1024 });
    await fs.promises.rename(temporario, binario);
    return binario;
  } catch (e) {
    await fs.promises.rm(temporario, { force: true }).catch(() => {});
    throw new UserError(`Não consegui preparar o yt-dlp na hospedagem: ${e.message}`);
  }
}

async function baixarDeRedeSocial(url, destino, { maxBytes, maxSegundos = 30, ytDlpPath } = {}) {
  if (!reconhecerLinkSocial(url)) throw new UserError('Para links de vídeo, use somente TikTok ou YouTube/Shorts com HTTPS.');
  const binario = await obterBinario(ytDlpPath);
  const padrao = `${destino}.%(ext)s`;
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync(binario, [
      '--ignore-config', '--no-playlist', '--no-progress', '--no-warnings', '--quiet', '--no-part', '--no-cache-dir',
      '--format', 'bestaudio/best', '--max-filesize', `${Math.ceil(maxBytes / (1024 * 1024))}M`,
      '--match-filter', `duration <= ${maxSegundos}`, '--socket-timeout', '20', '--retries', '2',
      '--output', padrao, '--print', 'after_move:filepath', '--', url,
    ], { timeout: 120_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }));
  } catch (e) {
    const detalhe = String(e.stderr || e.message || '');
    if (/does not pass filter|duration/i.test(detalhe)) throw new UserError(`O vídeo precisa ter até ${maxSegundos} segundos.`);
    if (/max-filesize|file is larger|larger than/i.test(detalhe)) throw new UserError('O áudio/vídeo ultrapassa o limite de 10 MB.');
    if (/private|unavailable|not available|unsupported url/i.test(detalhe)) throw new UserError('Não consegui acessar esse vídeo. Confira se o link é público e está correto.');
    throw new UserError(`Falha ao extrair o áudio do link. ${detalhe.slice(-350) || 'Tente novamente mais tarde.'}`);
  }

  const caminhoInformado = stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
  const candidato = caminhoInformado && path.resolve(caminhoInformado);
  if (!candidato || path.dirname(candidato) !== path.dirname(path.resolve(destino)) || !path.basename(candidato).startsWith(`${path.basename(destino)}.`)) {
    throw new UserError('O yt-dlp terminou, mas não encontrei o arquivo de áudio gerado.');
  }
  const stat = await fs.promises.stat(candidato).catch(() => null);
  if (!stat?.isFile()) throw new UserError('O yt-dlp não gerou um arquivo de áudio.');
  if (stat.size > maxBytes) {
    await fs.promises.rm(candidato, { force: true });
    throw new UserError('O áudio/vídeo ultrapassa o limite de 10 MB.');
  }
  await fs.promises.rename(candidato, destino);
  return stat.size;
}

module.exports = { reconhecerLinkSocial, baixarDeRedeSocial, obterBinario };
