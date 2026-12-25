'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { log: logPadrao } = require('../util/log');

const GITHUB_RELEASE_BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download';
const REGEX_TRYCLOUDFLARE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const TAMANHO_MIN_BINARIO = 1_000_000;

const ATIVOS_GITHUB = {
  'linux:x64': 'cloudflared-linux-amd64',
  'linux:arm64': 'cloudflared-linux-arm64',
  'win32:x64': 'cloudflared-windows-amd64.exe',
  'win32:ia32': 'cloudflared-windows-386.exe',
};

function resolverAtivoGithub(platform = process.platform, arch = process.arch) {
  const chave = `${platform}:${arch}`;
  const ativo = ATIVOS_GITHUB[chave];
  if (!ativo) {
    throw new Error(`Sistema/arquitetura sem binário automático do cloudflared (${chave}). Defina CLOUDFLARED_PATH manualmente.`);
  }
  return {
    ativo,
    url: `${GITHUB_RELEASE_BASE}/${ativo}`,
    nomeLocal: platform === 'win32' ? 'cloudflared.exe' : 'cloudflared',
  };
}

function extrairUrlTunel(texto) {
  const m = String(texto || '').match(REGEX_TRYCLOUDFLARE);
  return m ? m[0].toLowerCase() : null;
}

/** Garante que o binário oficial do cloudflared exista no disco, baixando do GitHub oficial se necessário. */
async function garantirCloudflared({ binDir, customPath = '', fetchImpl = fetch, log = logPadrao } = {}) {
  if (customPath && fs.existsSync(customPath)) {
    return customPath;
  }

  const { url, nomeLocal } = resolverAtivoGithub();
  fs.mkdirSync(binDir, { recursive: true });
  const destino = path.join(binDir, nomeLocal);

  if (fs.existsSync(destino)) {
    try {
      if (fs.statSync(destino).size >= TAMANHO_MIN_BINARIO) {
        return destino;
      }
    } catch {
      /* baixa novamente se stat falhar */
    }
  }

  log.info(`Baixando cloudflared oficial do GitHub (${url})...`);
  const res = await fetchImpl(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Falha ao baixar cloudflared do GitHub (HTTP ${res.status}).`);
  }

  const temp = path.join(binDir, `.${nomeLocal}.tmp-${process.pid}-${Date.now()}`);
  try {
    const out = fs.createWriteStream(temp);
    await pipeline(Readable.fromWeb(res.body), out);
    const size = fs.statSync(temp).size;
    if (size < TAMANHO_MIN_BINARIO) {
      throw new Error(`Binário baixado parece incompleto (${size} bytes).`);
    }
    fs.renameSync(temp, destino);
    if (process.platform !== 'win32') {
      fs.chmodSync(destino, 0o755);
    }
    log.info(`cloudflared pronto em ${destino} (${(size / (1024 * 1024)).toFixed(1)} MB).`);
    return destino;
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
}

/** Inicia um Cloudflare Quick Tunnel apontando para `localUrl` e resolve quando a URL pública estiver pronta. */
async function iniciarTunelCloudflare({
  localUrl,
  binDir,
  customPath = '',
  timeoutMs = 45_000,
  log = logPadrao,
  onUrlChange = null,
} = {}) {
  const binPath = await garantirCloudflared({ binDir, customPath, log });
  let encerrando = false;
  let processoAtual = null;
  let urlAtual = null;
  let timerReinicio = null;

  function abrirProcesso(primeiraVezResolve, primeiraVezReject) {
    let resolvido = false;
    const proc = spawn(binPath, ['tunnel', '--no-autoupdate', '--url', localUrl], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    processoAtual = proc;

    const timer = setTimeout(() => {
      if (resolvido) return;
      resolvido = true;
      primeiraVezReject?.(new Error('Tempo esgotado aguardando URL do Cloudflare Tunnel.'));
    }, timeoutMs);
    timer.unref?.();

    const processarSaida = (chunk) => {
      const linha = chunk.toString('utf8');
      const encontrada = extrairUrlTunel(linha);
      if (encontrada && encontrada !== urlAtual) {
        urlAtual = encontrada;
        log.info(`Cloudflare Tunnel ativo: ${encontrada}`);
        if (!resolvido && primeiraVezResolve) {
          resolvido = true;
          clearTimeout(timer);
          primeiraVezResolve(encontrada);
        } else {
          onUrlChange?.(encontrada);
        }
      }
    };

    proc.stdout.on('data', processarSaida);
    proc.stderr.on('data', processarSaida);

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (!resolvido && primeiraVezReject) {
        resolvido = true;
        primeiraVezReject(err);
      } else {
        log.error('Erro no processo cloudflared:', err.message);
      }
    });

    proc.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (processoAtual === proc) processoAtual = null;
      if (!resolvido && primeiraVezReject) {
        resolvido = true;
        primeiraVezReject(new Error(`cloudflared encerrou antes de abrir o túnel (código ${code ?? signal}).`));
        return;
      }
      if (!encerrando) {
        log.warn(`cloudflared encerrou inesperadamente (${code ?? signal}); reiniciando túnel em 5s...`);
        urlAtual = null;
        timerReinicio = setTimeout(() => {
          if (!encerrando) abrirProcesso(null, null);
        }, 5_000);
        timerReinicio.unref?.();
      }
    });
  }

  const urlInicial = await new Promise((resolve, reject) => {
    abrirProcesso(resolve, reject);
  });

  return {
    getUrl: () => urlAtual || urlInicial,
    parar: () => {
      encerrando = true;
      clearTimeout(timerReinicio);
      if (processoAtual) {
        try {
          processoAtual.kill('SIGTERM');
        } catch {
          /* ignora */
        }
      }
    },
  };
}

module.exports = {
  GITHUB_RELEASE_BASE,
  resolverAtivoGithub,
  extrairUrlTunel,
  garantirCloudflared,
  iniciarTunelCloudflare,
};
