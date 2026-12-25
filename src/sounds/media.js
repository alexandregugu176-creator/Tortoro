'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const { UserError } = require('../util/errors');

/** Caminhos dos binários: variável de ambiente > pacote npm > comando do sistema. */
function caminhoBinario(envVar, pacote, comando) {
  if (process.env[envVar]) return process.env[envVar];
  try {
    const p = require(pacote);
    const caminho = typeof p === 'string' ? p : p?.path;
    if (caminho) return caminho;
  } catch {
    /* pacote não instalado: usa o do sistema */
  }
  return comando;
}

const ffmpeg = () => caminhoBinario('FFMPEG_PATH', 'ffmpeg-static', 'ffmpeg');
const ffprobe = () => caminhoBinario('FFPROBE_PATH', 'ffprobe-static', 'ffprobe');

// Só contêineres de áudio/vídeo comuns. Isso barra playlists (HLS, concat...) que o ffmpeg
// também sabe abrir e que poderiam ser usadas para ler outros arquivos ou endereços.
const FORMATOS_PERMITIDOS = new Set([
  'mp3', 'ogg', 'wav', 'flac', 'aac', 'mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2',
  'matroska', 'webm', 'avi', 'asf', 'mpeg', 'mpegts', 'flv', 'amr', 'aiff', 'ac3', 'caf',
]);

const TOLERANCIA_SEGUNDOS = 0.15;

/** Converte "12", "12.5", "1:05" ou "01:02:03" para segundos. Retorna null se inválido. */
function parseTempo(texto) {
  const s = String(texto ?? '').trim();
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(s)) return null;
  const partes = s.split(':').map(Number);
  if (partes.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (partes.length === 1) return partes[0];
  if (partes.length === 2) {
    if (partes[1] >= 60) return null;
    return partes[0] * 60 + partes[1];
  }
  if (partes[1] >= 60 || partes[2] >= 60) return null;
  return partes[0] * 3600 + partes[1] * 60 + partes[2];
}

/** Converte "0:12-0:20" ou "12-20" em { inicio, fim }. Lança UserError se malformado. */
function parseTrecho(texto) {
  const m = String(texto ?? '').trim().match(/^([^\s-]+)-([^\s-]+)$/);
  if (!m) throw new UserError('Formato de recorte inválido, nya~ Use `inicio-fim`, ex.: `0:12-0:20` ou `5-15`~');
  const inicio = parseTempo(m[1]);
  const fim = parseTempo(m[2]);
  if (inicio === null || fim === null || fim <= inicio) {
    throw new UserError('Recorte inválido, nya~ O tempo final precisa ser maior que o inicial (ex.: `0:12-0:20`)~');
  }
  return { inicio, fim };
}

function executar(bin, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = String(stderr || '').slice(-2000);
        return reject(err);
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Lê formato, duração e se há faixa de áudio. */
async function inspecionar(arquivo) {
  let saida;
  try {
    ({ stdout: saida } = await executar(ffprobe(), [
      '-v', 'error', '-protocol_whitelist', 'file',
      '-print_format', 'json', '-show_format', '-show_streams', arquivo,
    ], { timeoutMs: 20_000 }));
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('ffprobe não encontrado. Instale as dependências (ffprobe-static) ou defina FFPROBE_PATH.');
    throw new UserError('Esse arquivo não parece ser um áudio ou vídeo válido.');
  }
  let info;
  try {
    info = JSON.parse(saida);
  } catch {
    throw new UserError('Não consegui ler esse arquivo.');
  }
  const formatos = String(info.format?.format_name || '').split(',');
  if (!formatos.some((f) => FORMATOS_PERMITIDOS.has(f))) {
    throw new UserError('Formato de arquivo não suportado. Envie um áudio ou vídeo comum (mp3, ogg, wav, mp4...).');
  }
  const temAudio = (info.streams || []).some((s) => s.codec_type === 'audio');
  const duracao = Number.parseFloat(info.format?.duration);
  return { temAudio, duracao: Number.isFinite(duracao) ? duracao : null };
}

async function duracaoDe(arquivo) {
  const { stdout } = await executar(ffprobe(), [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', arquivo,
  ], { timeoutMs: 20_000 });
  const d = Number.parseFloat(stdout);
  return Number.isFinite(d) ? d : null;
}

/**
 * Valida o arquivo baixado e grava uma cópia só com o áudio (Ogg/Opus 48 kHz estéreo; se o ffmpeg
 * não tiver Opus, cai para WAV). Devolve { arquivo, duracao, extensao }.
 * Se `inicio` e `fim` forem informados, recorta apenas esse trecho antes de validar o limite de segundos.
 */
async function prepararSom(entrada, destinoSemExtensao, { maxSegundos, inicio = null, fim = null }) {
  const info = await inspecionar(entrada);
  if (!info.temAudio) throw new UserError('Esse arquivo não tem faixa de áudio.');

  const temRecorte = inicio !== null && fim !== null;
  let duracaoRecorte = null;
  if (temRecorte) {
    if (!Number.isFinite(inicio) || !Number.isFinite(fim) || inicio < 0 || fim <= inicio) {
      throw new UserError('Recorte inválido: o fim precisa ser maior que o início.');
    }
    if (info.duracao !== null && inicio >= info.duracao) {
      throw new UserError(`O início do recorte (${inicio.toFixed(1)}s) passa da duração do arquivo (${info.duracao.toFixed(1)}s).`);
    }
    duracaoRecorte = info.duracao !== null ? Math.min(fim, info.duracao) - inicio : fim - inicio;
    if (duracaoRecorte > maxSegundos + TOLERANCIA_SEGUNDOS) {
      throw new UserError(`O trecho recortado passa de ${maxSegundos} segundos (tem ${duracaoRecorte.toFixed(1)}s).`);
    }
  } else if (info.duracao !== null && info.duracao > maxSegundos + TOLERANCIA_SEGUNDOS) {
    throw new UserError(`O som passa de ${maxSegundos} segundos (tem ${info.duracao.toFixed(1)}s).`);
  }

  const base = [
    '-nostdin', '-y', '-v', 'error', '-protocol_whitelist', 'file',
    ...(temRecorte ? ['-ss', String(inicio)] : []),
    '-i', entrada,
    '-map', '0:a:0', '-vn', '-sn', '-dn',
    '-t', String(temRecorte ? duracaoRecorte + 0.25 : maxSegundos + 1),
    '-ac', '2', '-ar', '48000',
  ];
  const tentativas = [
    { extensao: 'ogg', args: ['-c:a', 'libopus', '-b:a', '96k', '-f', 'ogg'] },
    { extensao: 'wav', args: ['-c:a', 'pcm_s16le', '-f', 'wav'] },
  ];

  let ultimoErro = null;
  for (const t of tentativas) {
    const saida = `${destinoSemExtensao}.${t.extensao}`;
    try {
      await executar(ffmpeg(), [...base, ...t.args, saida]);
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('ffmpeg não encontrado. Instale as dependências (ffmpeg-static) ou defina FFMPEG_PATH.');
      ultimoErro = e;
      fs.rmSync(saida, { force: true });
      continue;
    }
    const duracao = (await duracaoDe(saida)) ?? info.duracao;
    if (duracao === null || duracao <= 0) {
      fs.rmSync(saida, { force: true });
      throw new UserError('Não consegui medir a duração desse áudio.');
    }
    if (duracao > maxSegundos + TOLERANCIA_SEGUNDOS) {
      fs.rmSync(saida, { force: true });
      throw new UserError(`O som passa de ${maxSegundos} segundos.`);
    }
    return { arquivo: saida, duracao, extensao: t.extensao };
  }
  if (ultimoErro) console.error('[erro] ffmpeg falhou ao converter:', ultimoErro.stderr || ultimoErro.message);
  throw new UserError('Não consegui converter esse áudio.');
}

module.exports = { prepararSom, inspecionar, ffmpeg, ffprobe, FORMATOS_PERMITIDOS, parseTempo, parseTrecho };
