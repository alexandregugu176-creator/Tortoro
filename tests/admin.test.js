'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');

const { lerConfig } = require('../src/config');
const { Bancos } = require('../src/bancos');
const { Cooldowns } = require('../src/cooldowns');
const { Aniversarios } = require('../src/aniversario');
const { darBoasVindas } = require('../src/boasvindas');
const { tratar } = require('../src/router');
const { log } = require('../src/util/log');
const { AdminSettings, seedBancosDir } = require('../src/admin/settings');
const { criarAdminServer } = require('../src/admin/server');
const { silencioso } = require('./helpers');

function criarAmbienteTeste(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'totoro-admin-test-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const bancosDir = path.join(tmp, 'bancos');
  const dataDir = path.join(tmp, 'data');
  const bancosPadrao = path.resolve(__dirname, '../bancos');
  seedBancosDir(bancosDir, bancosPadrao, silencioso);

  const config = lerConfig({
    DISCORD_TOKEN: 'fake-token',
    BOMDIA_CHANNEL_ID: '1471563541181108344',
    GUILD_ID: '100000000000000001',
    DATA_DIR: dataDir,
    BANCOS_DIR: bancosDir,
    TOTORO_API_SECRET: 'super-secret-test-key',
    ADMIN_HOST: '127.0.0.1',
    ADMIN_PORT: '0',
  });

  const bancos = new Bancos({ dir: config.caminhos.bancos, log: silencioso });
  bancos.carregarTudo();
  const settings = new AdminSettings({ arquivo: config.caminhos.adminConfig, log: silencioso });
  const cooldowns = new Cooldowns();
  cooldowns.ate.set('u1', Date.now() + 60_000);

  const enviadas = [];
  const canalTexto = {
    id: '1471563541181108344',
    name: 'chat-geral',
    guildId: '100000000000000001',
    isTextBased: () => true,
    send: async (op) => {
      enviadas.push(op);
      return { id: '999999999999999999', content: op.content };
    },
    messages: { fetch: async () => new Map() },
  };

  const client = {
    isReady: () => true,
    user: { id: '200000000000000001', tag: 'Totoro#0001', setPresence: () => {} },
    ws: { ping: 37 },
    guilds: {
      cache: new Map([
        [
          '100000000000000001',
          {
            id: '100000000000000001',
            name: 'Servidor Teste',
            memberCount: 42,
            channels: { cache: new Map() },
          },
        ],
      ]),
    },
    channels: {
      fetch: async (id) => (id === canalTexto.id ? canalTexto : null),
    },
  };

  const aniversarios = new Aniversarios({ config, client, log: silencioso });
  const sons = { lista: () => [], tem: () => false, obter: () => null, caminho: () => null };
  const voice = { estaNaCall: () => false, canalDeVozId: () => null, tocandoAgora: null, ocupado: false, sair: () => {} };
  const bomdia = {
    lerEstado: () => ({ ultimoDia: '2026-12-14', ultimaMensagem: 'Bom dia!' }),
    enviarTeste: async () => 'Bom dia teste!',
  };

  const admin = criarAdminServer({
    config,
    client,
    bancos,
    cooldowns,
    sons,
    voice,
    bomdia,
    aniversarios,
    settings,
    log,
    botId: '200000000000000001',
  });

  return { tmp, config, bancos, settings, cooldowns, client, enviadas, admin, aniversarios, sons, voice, bomdia };
}

test('API admin exige Bearer token, responde status, bancos, aniversários, boas-vindas e manutenção', async (t) => {
  const { config, bancos, settings, cooldowns, enviadas, admin, sons, voice, bomdia } = criarAmbienteTeste(t);
  const addr = await admin.iniciar();
  t.after(() => admin.parar());

  const base = `http://127.0.0.1:${addr.port}`;
  const headers = {
    Authorization: `Bearer ${config.admin.secret}`,
    'Content-Type': 'application/json',
  };

  // Health público sem expor segredos
  const h = await fetch(`${base}/health`);
  assert.equal(h.status, 200);

  // Sem token -> 401
  const unauth = await fetch(`${base}/admin/status`);
  assert.equal(unauth.status, 401);
  const tokenNaUrl = await fetch(`${base}/api/bot/status?token=${config.admin.secret}`);
  assert.equal(tokenNaUrl.status, 401);

  // Status autenticado
  const stRes = await fetch(`${base}/admin/status`, { headers });
  assert.equal(stRes.status, 200);
  const st = await stRes.json();
  assert.equal(st.online, true);
  assert.equal(st.ping, 37);
  assert.equal(st.cooldownsCount, 1);

  // Enviar mensagem no Discord
  const msgRes = await fetch(`${base}/admin/discord/messages`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ channelId: '1471563541181108344', content: 'Oi pelo painel!' }),
  });
  assert.equal(msgRes.status, 200);
  assert.equal(enviadas.length, 1);
  assert.equal(enviadas[0].content, 'Oi pelo painel!');

  // Editar banco inválido -> 400 e não sobrescreve
  const badBank = await fetch(`${base}/admin/bancos/bomdia`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: 'Só uma entrada' }),
  });
  assert.equal(badBank.status, 400);

  // Editar banco válido -> 200 e recarrega
  const goodBank = await fetch(`${base}/admin/bancos/bomdia`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ content: 'Bom dia um!\n\nBom dia dois!' }),
  });
  assert.equal(goodBank.status, 200);
  assert.deepEqual(bancos.get('bomdia'), ['Bom dia um!', 'Bom dia dois!']);

  // Aniversários CRUD
  const addAniv = await fetch(`${base}/admin/aniversarios`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ userId: '123456789012345678', data: '18/04' }),
  });
  assert.equal(addAniv.status, 200);
  const listAniv = await (await fetch(`${base}/admin/aniversarios`, { headers })).json();
  assert.deepEqual(listAniv.aniversarios['123456789012345678'], { dia: 18, mes: 4 });

  const delAniv = await fetch(`${base}/admin/aniversarios/123456789012345678`, { method: 'DELETE', headers });
  assert.equal(delAniv.status, 200);

  // Boas-vindas configurável desativada bloqueia envio
  await fetch(`${base}/admin/boasvindas`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ ativo: false }),
  });
  const bv = await darBoasVindas(
    { id: '777777777777777777', user: { id: '777777777777777777', bot: false }, guild: { id: config.guildId } },
    { client: { channels: { fetch: async () => null } }, config, log: silencioso, settings },
  );
  assert.equal(bv, false);

  // Limpar cooldowns
  const clr = await (await fetch(`${base}/admin/cooldowns/clear`, { method: 'POST', headers })).json();
  assert.equal(clr.cleared, 1);
  assert.equal(cooldowns.ate.size, 0);

  // Modo manutenção bloqueia roteador público
  await fetch(`${base}/admin/bot/maintenance`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ enabled: true }),
  });
  let chamado = false;
  await tratar(
    {
      author: { bot: false },
      guild: { id: config.guildId },
      content: '~help',
      reply: async () => {
        chamado = true;
      },
    },
    { config, prefixo: '~', bancos, cooldowns, sons, voice, bomdia, aniversarios: null, settings, log: silencioso, botId: '200000000000000001' },
  );
  assert.equal(chamado, false);
});

test('WebSocket admin autentica e transmite init e logs em tempo real', async (t) => {
  const { config, admin } = criarAmbienteTeste(t);
  const addr = await admin.iniciar();
  t.after(() => admin.parar());

  const eventos = [];
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, {
      headers: { Authorization: `Bearer ${config.admin.secret}` },
    });
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      eventos.push(msg);
      if (msg.event === 'init') {
        log.info('Teste stream WebSocket');
      } else if (msg.event === 'log:new' && msg.data.message.includes('Teste stream WebSocket')) {
        ws.close();
        resolve();
      }
    });
  });

  assert.equal(eventos[0].event, 'init');
  assert.equal(eventos[0].data.status.online, true);
});

test('API admin suporta gerais, gatilhos, despedida, stats e teste de boas-vindas', async (t) => {
  const { config, settings, admin } = criarAmbienteTeste(t);
  const addr = await admin.iniciar();
  t.after(() => admin.parar());

  const base = `http://127.0.0.1:${addr.port}`;
  const headers = {
    Authorization: `Bearer ${config.admin.secret}`,
    'Content-Type': 'application/json',
  };

  // Configurações gerais
  const putGeral = await fetch(`${base}/admin/settings/geral`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ maxSons: 35, apagarComandosSom: true }),
  });
  assert.equal(putGeral.status, 200);
  assert.equal(settings.get().geral.maxSons, 35);
  assert.equal(settings.get().geral.apagarComandosSom, true);

  // Gatilhos personalizados
  const putGat = await fetch(`${base}/admin/gatilhos`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ gatilhos: [{ id: 'g1', gatilho: 'café', tipo: 'texto', resposta: 'Quero café!' }] }),
  });
  assert.equal(putGat.status, 200);
  assert.equal(settings.get().gatilhosCustomizados.length, 1);

  // Despedida
  const putDesp = await fetch(`${base}/admin/despedida`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ ativo: false }),
  });
  assert.equal(putDesp.status, 200);
  assert.equal(settings.get().despedida.ativo, false);

  // Stats e voice/stop
  const stRes = await fetch(`${base}/admin/stats`, { headers });
  assert.equal(stRes.status, 200);
  const stopRes = await fetch(`${base}/admin/voice/stop`, { method: 'POST', headers });
  assert.equal(stopRes.status, 200);
});

test('Dashboard serve HTML e assets locais, preservando erros e autenticação da API', async (t) => {
  const { admin } = criarAmbienteTeste(t);
  const addr = await admin.iniciar();
  t.after(() => admin.parar());
  const base = `http://127.0.0.1:${addr.port}`;

  for (const route of ['/', '/dashboard', '/dashboard/status']) {
    const response = await fetch(`${base}${route}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    const html = await response.text();
    assert.match(html, /Totoro • Dashboard/);
    assert.match(html, /autocomplete="current-password"/);
    assert.doesNotMatch(html, new RegExp(admin.senha));
    assert.doesNotMatch(html, /https?:\/\//);
  }
  for (const [asset, type] of [['dashboard.js', 'application/javascript'], ['dashboard.css', 'text/css']]) {
    const response = await fetch(`${base}/${asset}`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(type));
    assert.ok((await response.text()).length > 0);
  }
  for (const route of ['/missing.js', '/api/missing', '/api/botany/status']) {
    const response = await fetch(`${base}${route}`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /application\/json/);
  }
  assert.equal((await fetch(`${base}/api/bot/status`)).status, 401);
});

test('Login da dashboard valida senha, protege cookie e revoga a sessão no logout', async (t) => {
  const { admin } = criarAmbienteTeste(t);
  const addr = await admin.iniciar();
  t.after(() => admin.parar());
  const base = `http://127.0.0.1:${addr.port}`;
  const login = (password) => fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
    body: JSON.stringify({ password }),
  });

  assert.deepEqual(await (await fetch(`${base}/api/auth/me`)).json(), { authenticated: false });
  assert.equal((await login('senha-incorreta')).status, 401);
  const response = await login(admin.senha);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  const setCookie = response.headers.get('set-cookie');
  for (const flag of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Max-Age=28800']) assert.ok(setCookie.includes(flag));
  const headers = { Cookie: setCookie.split(';')[0], 'Content-Type': 'application/json' };
  assert.deepEqual(await (await fetch(`${base}/api/auth/me`, { headers })).json(), { authenticated: true });
  assert.equal((await fetch(`${base}/api/bot/status`, { headers })).status, 200);

  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`, { headers });
  t.after(() => ws.terminate());
  await new Promise((resolve, reject) => {
    ws.once('message', resolve);
    ws.once('error', reject);
  });
  const socketClosed = new Promise((resolve) => ws.once('close', (code) => resolve(code)));

  const crossSite = await fetch(`${base}/api/bot/bot/maintenance`, {
    method: 'POST', headers: { ...headers, Origin: 'https://attacker.example' }, body: '{"enabled":true}',
  });
  assert.equal(crossSite.status, 403);
  const sameOrigin = await fetch(`${base}/api/bot/bot/maintenance`, {
    method: 'POST', headers: { ...headers, Origin: base }, body: '{"enabled":true}',
  });
  assert.equal(sameOrigin.status, 200);

  const logout = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers });
  assert.equal(logout.status, 200);
  assert.equal(await socketClosed, 1008);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await fetch(`${base}/api/bot/status`, { headers })).status, 401);
  assert.deepEqual(await (await fetch(`${base}/api/auth/me`, { headers })).json(), { authenticated: false });
  const malformed = await fetch(`${base}/api/auth/me`, { headers: { Cookie: 'totoro_admin_session=%ZZ' } });
  assert.equal(malformed.status, 200);
  assert.deepEqual(await malformed.json(), { authenticated: false });
});

test('Login bloqueia tentativas mesmo com headers de IP forjados e rejeita origem externa', async (t) => {
  const { admin } = criarAmbienteTeste(t);
  const addr = await admin.iniciar();
  t.after(() => admin.parar());
  const base = `http://127.0.0.1:${addr.port}`;
  const crossSite = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: admin.senha }),
  });
  assert.equal(crossSite.status, 403);
  assert.equal(crossSite.headers.get('set-cookie'), null);
  const oversized = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'x'.repeat(5000) }),
  });
  assert.equal(oversized.status, 413);
  for (let i = 0; i < 9; i++) {
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: {
        'Content-Type': 'application/json', 'CF-Connecting-IP': `192.0.2.${i}`, 'X-Forwarded-For': `192.0.2.${i}`,
      }, body: JSON.stringify({ password: 'incorreta' }),
    });
    assert.equal(response.status, i < 8 ? 401 : 429);
  }
});
