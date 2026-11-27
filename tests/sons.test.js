'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { enderecoBloqueado, validarUrl, baixarArquivo } = require('../src/sounds/download');
const { SonsStore } = require('../src/sounds/store');
const { nomesReservados } = require('../src/commands');
const { tratar } = require('../src/router');
const { UserError } = require('../src/util/errors');
const { configDeTeste, pastaTemp, silencioso, mensagem, contexto } = require('./helpers');

/* ---------- Arquivos de teste gerados com o ffmpeg do sistema ---------- */

const midia = pastaTemp('midia-');
const ff = (args) => execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-v', 'error', '-y', ...args]);
const arquivo = (nome) => path.join(midia, nome);

ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', arquivo('curto.mp3')]);
ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', arquivo('trinta.wav')]);
ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=40', arquivo('longo.mp3')]);
ff(['-f', 'lavfi', '-i', 'testsrc=duration=2:size=64x64:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=2',
  '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', arquivo('video.mp4')]);
ff(['-f', 'lavfi', '-i', 'testsrc=duration=2:size=64x64:rate=10', '-c:v', 'mpeg4', arquivo('mudo.mp4')]);
fs.writeFileSync(arquivo('texto.mp3'), 'isto não é áudio, só texto');
fs.writeFileSync(arquivo('playlist.m3u8'), '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile:///etc/passwd\n#EXT-X-ENDLIST\n');

/* ---------- Servidor HTTP local (só para os testes; o downloader real bloqueia localhost) ---------- */

let servidor;
let base;
test.before(async () => {
  servidor = http.createServer((req, res) => {
    if (req.url === '/redir') {
      res.writeHead(302, { Location: '/curto.mp3' });
      return res.end();
    }
    if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      return res.end();
    }
    if (req.url === '/404') {
      res.writeHead(404);
      return res.end();
    }
    if (req.url === '/infinito') {
      res.writeHead(200);
      const t = setInterval(() => res.write(Buffer.alloc(1024 * 1024)), 1);
      res.on('close', () => clearInterval(t));
      return;
    }
    if (req.url === '/lento') {
      res.writeHead(200);
      return; // nunca termina
    }
    const arq = arquivo(req.url.slice(1));
    if (fs.existsSync(arq)) {
      res.writeHead(200);
      return res.end(fs.readFileSync(arq));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(() => servidor.close());

function novoStore(extra = {}) {
  const config = configDeTeste(pastaTemp('dados-'));
  const store = new SonsStore({
    config,
    nomesReservados,
    log: silencioso,
    opcoesDownload: { inseguroParaTestes: true },
    ...extra,
  });
  store.iniciar();
  return { store, config };
}

/* ---------- SSRF ---------- */

test('enderecoBloqueado: internos bloqueados, públicos liberados', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0',
    '100.64.0.1', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '::ffff:10.0.0.1', '64:ff9b::7f00:1', 'ff02::1', 'não-é-ip']) {
    assert.equal(enderecoBloqueado(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '151.101.1.1']) {
    assert.equal(enderecoBloqueado(ip), false, ip);
  }
});

test('validarUrl: só http/https, portas padrão, sem credenciais, sem IP interno', () => {
  assert.throws(() => validarUrl('ftp://x.com/a.mp3'), /http ou https/);
  assert.throws(() => validarUrl('file:///etc/passwd'), /http ou https/);
  assert.throws(() => validarUrl('not a url'), /não é válido/);
  assert.throws(() => validarUrl('http://user:pass@example.com/a.mp3'), /usuário e senha/);
  assert.throws(() => validarUrl('http://example.com:8080/a.mp3'), /portas padrão/);
  assert.throws(() => validarUrl('http://127.0.0.1/a.mp3'), /não permitido/);
  assert.throws(() => validarUrl('http://[::1]/a.mp3'), /não permitido/);
  assert.throws(() => validarUrl('http://169.254.169.254/latest/meta-data'), /não permitido/);
  assert.ok(validarUrl('https://cdn.discordapp.com/attachments/1/2/a.mp3'));
});

test('download de verdade bloqueia localhost por DNS (lookup seguro) e por IP literal', async () => {
  const dest = arquivo('nao-deve-existir.bin');
  await assert.rejects(baixarArquivo('http://localhost/a.mp3', dest, { maxBytes: 1e6 }), UserError);
  await assert.rejects(baixarArquivo('http://127.0.0.1/a.mp3', dest, { maxBytes: 1e6 }), /não permitido/);
  assert.equal(fs.existsSync(dest), false);
});

/* ---------- Download ---------- */

test('download: segue redirecionamento e respeita o limite de bytes durante o download', async () => {
  const dest = arquivo('baixado.bin');
  const bytes = await baixarArquivo(`${base}/redir`, dest, { maxBytes: 1e6, inseguroParaTestes: true });
  assert.ok(bytes > 1000);

  await assert.rejects(baixarArquivo(`${base}/infinito`, arquivo('inf.bin'), { maxBytes: 500_000, inseguroParaTestes: true }), /10 MB/);
  assert.equal(fs.existsSync(arquivo('inf.bin')), false, 'arquivo parcial apagado');
  await assert.rejects(baixarArquivo(`${base}/loop`, arquivo('loop.bin'), { maxBytes: 1e6, inseguroParaTestes: true }), /redireciona vezes demais/);
  await assert.rejects(baixarArquivo(`${base}/404`, arquivo('x.bin'), { maxBytes: 1e6, inseguroParaTestes: true }), /HTTP 404/);
  await assert.rejects(baixarArquivo(`${base}/lento`, arquivo('l.bin'), { maxBytes: 1e6, timeoutMs: 300, inseguroParaTestes: true }), /demorou demais/);
});

/* ---------- Store + validação com ffmpeg real ---------- */

test('adiciona áudio: converte, salva em disco, grava no índice e sobrevive a reinício', async () => {
  const { store, config } = novoStore();
  const r = await store.adicionar({ nome: 'Honk', url: `${base}/curto.mp3`, autorId: '1' });
  assert.equal(r.nome, 'honk');
  assert.ok(r.duracao > 2.5 && r.duracao < 3.5);
  assert.ok(fs.existsSync(store.caminho('honk')));
  assert.deepEqual(store.lista(), ['honk']);

  const outro = new SonsStore({ config, nomesReservados, log: silencioso });
  outro.iniciar();
  assert.deepEqual(outro.lista(), ['honk']);
  assert.deepEqual(fs.readdirSync(config.caminhos.tmp), [], 'sem lixo em tmp');
});

test('aceita vídeo e aproveita só o áudio', async () => {
  const { store } = novoStore();
  const r = await store.adicionar({ nome: 'clipe', url: `${base}/video.mp4` });
  const out = execFileSync(process.env.FFPROBE_PATH || 'ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', store.caminho('clipe')]).toString();
  assert.equal(out.trim(), 'audio');
  assert.ok(r.duracao > 1.5);
});

test('limite de 30 segundos: 30s passa, 40s é recusado', async () => {
  const { store } = novoStore();
  await store.adicionar({ nome: 'trinta', url: `${base}/trinta.wav` });
  await assert.rejects(store.adicionar({ nome: 'longo', url: `${base}/longo.mp3` }), /passa de 30 segundos/);
  assert.equal(store.tem('longo'), false);
});

test('recusa arquivo sem áudio, texto disfarçado e playlist (HLS)', async () => {
  const { store, config } = novoStore();
  await assert.rejects(store.adicionar({ nome: 'mudo', url: `${base}/mudo.mp4` }), /não tem faixa de áudio/);
  await assert.rejects(store.adicionar({ nome: 'texto', url: `${base}/texto.mp3` }), /não parece ser um áudio/);
  await assert.rejects(store.adicionar({ nome: 'lista', url: `${base}/playlist.m3u8` }), UserError);
  assert.deepEqual(store.lista(), []);
  assert.deepEqual(fs.readdirSync(config.caminhos.tmp), []);
});

test('limite de 10 MB é aplicado ao baixar', async () => {
  const { store } = novoStore({ opcoesDownload: { inseguroParaTestes: true } });
  store.config = { ...store.config, limites: { ...store.config.limites, MAX_SOM_BYTES: 2000 } };
  await assert.rejects(store.adicionar({ nome: 'grande', url: `${base}/trinta.wav` }), /10 MB/);
});

test('nomes: minúsculas, só letras/números/hífen, sem comandos fixos', () => {
  const { store } = novoStore();
  assert.equal(store.validarNome('  Meu-Som2 '), 'meu-som2');
  for (const ruim of ['', 'com espaço', 'açaí', 'som_1', 'som!', '-hifen', 'a'.repeat(33), '../etc', 'som.mp3']) {
    assert.throws(() => store.validarNome(ruim), UserError, JSON.stringify(ruim));
  }
  for (const reservado of ['help', 'SONS', 'sair', 'addsom', 'remsom', 'bomdia', 'kenny', 'musica', 'ff', 'letra', 'escolhe', 'elogiar', 'xingar', 'implicar']) {
    assert.throws(() => store.validarNome(reservado), /nome de um comando/, reservado);
  }
});

test('nome repetido é recusado e avisado (não substitui)', async () => {
  const { store } = novoStore();
  await store.adicionar({ nome: 'honk', url: `${base}/curto.mp3` });
  const antes = fs.statSync(store.caminho('honk')).mtimeMs;
  await assert.rejects(store.adicionar({ nome: 'HONK', url: `${base}/video.mp4` }), /Já existe um som chamado "honk"/);
  assert.equal(fs.statSync(store.caminho('honk')).mtimeMs, antes);
});

test('limite de 20 sons: o 21º é recusado até alguém remover um', async () => {
  const { store } = novoStore({
    baixar: async (_u, dest) => fs.writeFileSync(dest, 'x'),
    preparar: async (_e, saida) => {
      fs.writeFileSync(`${saida}.ogg`, 'ogg');
      return { arquivo: `${saida}.ogg`, duracao: 1, extensao: 'ogg' };
    },
  });
  for (let i = 1; i <= 20; i++) await store.adicionar({ nome: `som${i}`, url: 'http://x' });
  assert.equal(store.lista().length, 20);
  await assert.rejects(store.adicionar({ nome: 'extra', url: 'http://x' }), /cheinho \(20 sons\)/);
  await store.remover('som7');
  await store.adicionar({ nome: 'extra', url: 'http://x' });
  assert.equal(store.lista().length, 20);
});

test('adições simultâneas não estouram o limite nem duplicam nome', async () => {
  const { store } = novoStore({
    baixar: async (_u, dest) => { await new Promise((r) => setTimeout(r, 5)); fs.writeFileSync(dest, 'x'); },
    preparar: async (_e, saida) => {
      fs.writeFileSync(`${saida}.ogg`, 'ogg');
      return { arquivo: `${saida}.ogg`, duracao: 1, extensao: 'ogg' };
    },
  });
  const rs = await Promise.allSettled([
    ...Array.from({ length: 25 }, (_, i) => store.adicionar({ nome: `s${i}`, url: 'http://x' })),
    store.adicionar({ nome: 's0', url: 'http://x' }),
  ]);
  assert.equal(store.lista().length, 20);
  assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 20);
});

test('~remsom: remove e apaga o arquivo; nome inexistente é avisado', async () => {
  const { store } = novoStore();
  await store.adicionar({ nome: 'honk', url: `${base}/curto.mp3` });
  const caminho = store.caminho('honk');
  await store.remover('honk');
  assert.equal(fs.existsSync(caminho), false);
  assert.equal(store.tem('honk'), false);
  await assert.rejects(store.remover('honk'), /Não existe um som/);
});

/* ---------- Comandos de som via roteador ---------- */

const CARGO = '222222222222222222';

function ctxComStore(extra = {}) {
  const { store, config } = novoStore();
  const { ctx } = contexto({ sons: store, config, ...extra });
  return { ctx, store };
}
const rodar = async (conteudo, ctx, extras) => {
  const msg = mensagem({ conteudo, ...extras });
  await tratar(msg, ctx);
  return msg;
};

test('~addsom: três caminhos (link, anexo, resposta a mensagem com anexo)', async () => {
  const { ctx, store } = ctxComStore();
  const link = await rodar(`~addsom um ${base}/curto.mp3`, ctx);
  assert.match(link.chamadas[0].content, /Som `um` adicionado/);

  const anexo = await rodar('~addsom dois', ctx, { anexos: [{ url: `${base}/video.mp4`, size: 5000 }] });
  assert.match(anexo.chamadas[0].content, /Som `dois` adicionado/);

  const resp = await rodar('~addsom tres', ctx, {
    referencia: '777',
    respondida: { attachments: { first: () => ({ url: `${base}/curto.mp3`, size: 5000 }) } },
  });
  assert.match(resp.chamadas[0].content, /Som `tres` adicionado/);
  assert.deepEqual(store.lista(), ['dois', 'tres', 'um']);
});

test('~addsom: o link no comando tem prioridade sobre anexo; <link> com colchetes funciona', async () => {
  const { ctx, store } = ctxComStore();
  await rodar(`~addsom um <${base}/curto.mp3>`, ctx, { anexos: [{ url: `${base}/404`, size: 10 }] });
  assert.ok(store.tem('um'));
});

test('~addsom: erros de uso e de origem viram avisos claros', async () => {
  const { ctx } = ctxComStore();
  assert.match((await rodar('~addsom', ctx)).chamadas[0].content, /Uso:/);
  assert.match((await rodar('~addsom nome', ctx)).chamadas[0].content, /Uso:/);
  assert.match((await rodar('~addsom nome a b', ctx)).chamadas[0].content, /Uso:/);
  assert.match((await rodar('~addsom help http://x.com/a.mp3', ctx)).chamadas[0].content, /nome de um comando/);
  assert.match((await rodar('~addsom nome', ctx, { referencia: '1', respondida: { attachments: { first: () => undefined } } })).chamadas[0].content, /não tem anexo/);
  assert.match((await rodar('~addsom nome', ctx, { referencia: '1' })).chamadas[0].content, /Não consegui ler a mensagem/);
  assert.match((await rodar('~addsom nome', ctx, { anexos: [{ url: 'http://x', size: 11 * 1024 * 1024 }] })).chamadas[0].content, /10 MB/);
  assert.match((await rodar('~addsom nome file:///etc/passwd', ctx)).chamadas[0].content, /http ou https/);
});

test('~addsom: validações de nome e limite acontecem antes de baixar', async () => {
  let baixou = 0;
  const { store } = novoStore({ baixar: async () => { baixou++; throw new UserError('x'); } });
  const { ctx } = contexto({ sons: store });
  await rodar('~addsom help http://x.com/a.mp3', ctx);
  await rodar('~addsom nome_ruim http://x.com/a.mp3', ctx);
  assert.equal(baixou, 0);
});

test('~sons: lista vazia e lista com contagem', async () => {
  const { ctx } = ctxComStore();
  assert.match((await rodar('~sons', ctx)).chamadas[0].content, /nenhum som/);
  await rodar(`~addsom beta ${base}/curto.mp3`, ctx);
  await rodar(`~addsom alfa ${base}/curto.mp3`, ctx);
  const t = (await rodar('~sons', ctx)).chamadas[0].content;
  assert.match(t, /Sons \(2\/20\)/);
  assert.ok(t.indexOf('~alfa') < t.indexOf('~beta'));
});

test('~remsom: só com o cargo configurado', async () => {
  const { ctx, store } = ctxComStore({ voice: { tocandoAgora: null } });
  await rodar(`~addsom honk ${base}/curto.mp3`, ctx);

  const sem = await rodar('~remsom honk', ctx, { cargos: [] });
  assert.match(sem.chamadas[0].content, /Só quem tem o cargo/);
  assert.ok(store.tem('honk'));

  const outroCargo = await rodar('~remsom honk', ctx, { cargos: ['333333333333333333'] });
  assert.match(outroCargo.chamadas[0].content, /Só quem tem o cargo/);

  const ok = await rodar('~remsom honk', ctx, { cargos: [CARGO] });
  assert.match(ok.chamadas[0].content, /removido/);
  assert.equal(store.tem('honk'), false);

  assert.match((await rodar('~remsom', ctx, { cargos: [CARGO] })).chamadas[0].content, /Uso:/);
  assert.match((await rodar('~remsom fantasma', ctx, { cargos: [CARGO] })).chamadas[0].content, /Não existe/);
});

test('~remsom: não remove o som que está tocando; sem cargo configurado ninguém remove', async () => {
  const { ctx, store } = ctxComStore({ voice: { tocandoAgora: 'honk' } });
  await rodar(`~addsom honk ${base}/curto.mp3`, ctx);
  assert.match((await rodar('~remsom honk', ctx, { cargos: [CARGO] })).chamadas[0].content, /tocando agora/);
  assert.ok(store.tem('honk'));

  ctx.config = { ...ctx.config, remsomRoleId: null };
  assert.match((await rodar('~remsom honk', ctx, { cargos: [CARGO] })).chamadas[0].content, /Só quem tem o cargo/);
});

test('~<nome do som>: precisa estar numa call; toca com o canal de quem pediu', async () => {
  const chamadas = [];
  const { ctx, store } = ctxComStore({ voice: { tocar: async (a) => chamadas.push(a) } });
  await rodar(`~addsom honk ${base}/curto.mp3`, ctx);

  const fora = await rodar('~honk', ctx);
  assert.match(fora.chamadas[0].content, /Entre em um canal de voz/);
  assert.equal(chamadas.length, 0);

  const canal = { id: 'voz-1' };
  const dentro = await rodar('~HONK', ctx, { canalVoz: canal });
  assert.equal(dentro.chamadas.length, 0);
  assert.equal(chamadas[0].nome, 'honk');
  assert.equal(chamadas[0].canalVoz, canal);
  assert.ok(store.tem('honk'));
});

test('~sair: só quem está na call com o Totoro', async () => {
  let saiu = 0;
  const voice = { estaNaCall: () => true, canalDeVozId: () => 'voz-1', sair: () => saiu++ };
  const { ctx } = ctxComStore({ voice });

  const fora = await rodar('~sair', ctx);
  assert.match(fora.chamadas[0].content, /Só quem está na call/);
  const outraCall = await rodar('~sair', ctx, { canalVoz: { id: 'voz-2' } });
  assert.match(outraCall.chamadas[0].content, /Só quem está na call/);
  assert.equal(saiu, 0);

  const ok = await rodar('~sair', ctx, { canalVoz: { id: 'voz-1' } });
  assert.match(ok.chamadas[0].content, /Saindo/);
  assert.equal(saiu, 1);

  ctx.voice = { estaNaCall: () => false };
  assert.match((await rodar('~sair', ctx, { canalVoz: { id: 'voz-1' } })).chamadas[0].content, /Não estou em nenhuma call/);
});

test('links de TikTok e YouTube são reconhecidos para extração com yt-dlp', () => {
  const { reconhecerLinkSocial } = require('../src/sounds/yt-dlp');
  assert.equal(reconhecerLinkSocial('https://www.youtube.com/shorts/abc123'), true);
  assert.equal(reconhecerLinkSocial('https://youtu.be/abc123'), true);
  assert.equal(reconhecerLinkSocial('https://vm.tiktok.com/ZMabc123/'), true);
  assert.equal(reconhecerLinkSocial('https://www.tiktok.com/@user/video/123'), true);
  assert.equal(reconhecerLinkSocial('http://www.tiktok.com/@user/video/123'), false);
  assert.equal(reconhecerLinkSocial('https://youtube.com.evil.example/shorts/abc'), false);
  assert.equal(reconhecerLinkSocial('https://example.com/video'), false);
});
