'use strict';

const crypto = require('node:crypto');

const COOKIE_NAME = 'totoro_admin_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_TENTATIVAS = 8;
const JANELA_BLOQUEIO_MS = 10 * 60 * 1000;

function sha256(texto) {
  return crypto.createHash('sha256').update(String(texto ?? ''), 'utf8').digest();
}

function compararSeguro(a, b) {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function hmac(texto, secret) {
  return crypto.createHmac('sha256', secret).update(texto, 'utf8').digest('base64url');
}

function gerarSenhaAleatoria(bytes = 12) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function criarTokenSessao(secret, agora = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ sub: 'owner', exp: agora + SESSION_TTL_MS, nonce: crypto.randomBytes(16).toString('hex') }), 'utf8').toString('base64url');
  return `${payload}.${hmac(payload, secret)}`;
}

function verificarTokenSessao(token, secret, agora = Date.now()) {
  if (!token || typeof token !== 'string') return false;
  const partes = token.split('.');
  if (partes.length !== 2) return false;
  const [payload, sig] = partes;
  if (!compararSeguro(sig, hmac(payload, secret))) return false;
  try {
    const dados = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return dados?.sub === 'owner' && typeof dados?.exp === 'number' && dados.exp > agora;
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const out = Object.create(null);
  if (!header) return out;
  for (const par of String(header).split(';')) {
    const idx = par.indexOf('=');
    if (idx === -1) continue;
    const k = par.slice(0, idx).trim();
    const v = par.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch { /* ignora cookies malformados */ }
    }
  }
  return out;
}

function criarAuth({ password, sessionSecret }) {
  const senhaAtiva = password || gerarSenhaAleatoria();
  const segredoSessao = sessionSecret || crypto.randomBytes(32).toString('hex');
  const tentativas = new Map();
  const sessoes = new Map();

  function ipDe(req) {
    // Headers encaminhados podem ser forjados em acessos diretos ao servidor.
    return req.socket?.remoteAddress || 'unknown';
  }

  function limparAntigos(agora) {
    for (const [ip, info] of tentativas) {
      if (agora - info.inicio > JANELA_BLOQUEIO_MS) tentativas.delete(ip);
    }
  }

  function estaBloqueado(ip, agora = Date.now()) {
    limparAntigos(agora);
    const info = tentativas.get(ip);
    return Boolean(info && info.contagem >= MAX_TENTATIVAS);
  }

  function registrarFalha(ip, agora = Date.now()) {
    const atual = tentativas.get(ip);
    if (!atual || agora - atual.inicio > JANELA_BLOQUEIO_MS) {
      tentativas.set(ip, { contagem: 1, inicio: agora });
    } else {
      atual.contagem += 1;
    }
  }

  function estaAutenticado(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    const expira = sessoes.get(token);
    if (!expira || expira <= Date.now()) {
      sessoes.delete(token);
      return false;
    }
    return verificarTokenSessao(token, segredoSessao);
  }

  function cookieHeader(valor, maxAgeSegundos, req) {
    const isHttps = Boolean(req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https');
    const partes = [
      `${COOKIE_NAME}=${encodeURIComponent(valor)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeSegundos}`,
    ];
    if (isHttps) partes.push('Secure');
    return partes.join('; ');
  }

  function tentarLogin(req, body) {
    const ip = ipDe(req);
    if (estaBloqueado(ip)) {
      return { status: 429, body: { error: 'Muitas tentativas incorretas. Aguarde alguns minutos.' } };
    }
    const recebida = String(body?.password || '');
    if (!compararSeguro(recebida, senhaAtiva)) {
      registrarFalha(ip);
      return { status: 401, body: { error: 'Senha incorreta.' } };
    }
    tentativas.delete(ip);
    for (const [token, expira] of sessoes) {
      if (expira <= Date.now()) sessoes.delete(token);
    }
    // Limita uso de memória e revoga a sessão mais antiga ao atingir o limite.
    if (sessoes.size >= 32) sessoes.delete(sessoes.keys().next().value);
    const token = criarTokenSessao(segredoSessao);
    sessoes.set(token, Date.now() + SESSION_TTL_MS);
    return {
      status: 200,
      cookie: cookieHeader(token, Math.floor(SESSION_TTL_MS / 1000), req),
      body: { ok: true },
    };
  }

  function logoutCookie(req) {
    sessoes.delete(parseCookies(req.headers.cookie)[COOKIE_NAME]);
    return cookieHeader('', 0, req);
  }

  return {
    senha: senhaAtiva,
    estaAutenticado,
    tentarLogin,
    logoutCookie,
  };
}

module.exports = {
  COOKIE_NAME,
  compararSeguro,
  gerarSenhaAleatoria,
  criarTokenSessao,
  verificarTokenSessao,
  parseCookies,
  criarAuth,
};
