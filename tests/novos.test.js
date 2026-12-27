'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { tratar } = require('../src/router');
const { StatsStore } = require('../src/stats');
const { Lembretes, parseDuracaoLembrete } = require('../src/lembretes');
const { SomEntradaStore, tratarMudancaVoz } = require('../src/sounds/entrada');
const { parseTempo, parseTrecho, prepararSom } = require('../src/sounds/media');
const { Aniversarios, diasAteAniversario } = require('../src/aniversario');
const { darDespedida } = require('../src/boasvindas');
const { escolherResposta, responderMencao } = require('../src/mencoes');
const { AdminSettings } = require('../src/admin/settings');
const { pastaTemp, configDeTeste, bancosReais, mensagem, contexto, silencioso } = require('./helpers');

const CARGO = '222222222222222222';
const rodar = async (conteudo, ctx, extras) => {
  const msg = mensagem({ conteudo, ...extras });
  await tratar(msg, ctx);
  return msg;
};

test('~ship calcula compatibilidade determinística e aceita 1 ou 2 menções', async () => {
  const { ctx } = contexto();
  const erro = await rodar('~ship oi', ctx);
  assert.match(erro.chamadas[0].content, /Marque 1 ou 2 pessoas/);

  const um = await rodar('~ship <@200000000000000002>', ctx, { mencoes: ['200000000000000002'] });
  const dois = await rodar('~ship <@100000000000000001> <@200000000000000002>', ctx, {
    mencoes: ['100000000000000001', '200000000000000002'],
  });
  assert.match(um.chamadas[0].content, /Ship do dia/);
  assert.match(um.chamadas[0].content, /\*\*56%\*\*/);
  assert.match(dois.chamadas[0].content, /\*\*56%\*\*/);
});

test('~chance responde com porcentagem e neutraliza @everyone', async () => {
  const { ctx } = contexto({ rnd: () => 0.75 });
  const semArgs = await rodar('~chance', ctx);
  assert.match(semArgs.chamadas[0].content, /Pergunte/);

  const ok = await rodar('~chance de @everyone ganhar', ctx);
  assert.match(ok.chamadas[0].content, /75%/);
  assert.equal(ok.chamadas[0].content.includes('@everyone'), false);
});

test('~roleta sorteia um humano da call e ignora bots', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const fora = await rodar('~roleta', ctx);
  assert.match(fora.chamadas[0].content, /Entre em um canal de voz/);

  const canalVoz = {
    id: 'voz-1',
    members: new Map([
      ['b1', { id: 'b1', user: { id: 'b1', bot: true } }],
      ['u1', { id: 'u1', user: { id: 'u1', bot: false } }],
    ]),
  };
  const ok = await rodar('~roleta', ctx, { canalVoz });
  assert.match(ok.chamadas[0].content, /<@u1>/);
  assert.deepEqual(ok.chamadas[0].allowedMentions.users, ['u1']);
});

test('StatsStore e ~placar contabilizam elogios, xingamentos, implicadas e sons', async () => {
  const dados = pastaTemp('stats-');
  const config = configDeTeste(dados);
  fs.mkdirSync(config.caminhos.dados, { recursive: true });
  const stats = new StatsStore({ arquivo: config.caminhos.stats, log: silencioso });
  const { ctx } = contexto({ stats, config });

  await rodar('~elogiar <@200000000000000002>', ctx, { mencoes: ['200000000000000002'] });
  await rodar('~xingar <@200000000000000002>', ctx, { mencoes: ['200000000000000002'] });
  await rodar('~implicar <@200000000000000002> oi', ctx, { mencoes: ['200000000000000002'] });
  stats.registrarSom('honk');

  const placar = await rodar('~placar', ctx);
  const txt = placar.chamadas[0].content;
  assert.match(txt, /Mais elogiados/);
  assert.match(txt, /Mais xingados/);
  assert.match(txt, /Mais implicados/);
  assert.match(txt, /~honk.*1x/);
});

test('Lembretes: parse, agendamento, persistência e disparo automático', async () => {
  assert.equal(parseDuracaoLembrete('15m'), 15 * 60_000);
  assert.equal(parseDuracaoLembrete('1h30m'), 90 * 60_000);
  assert.equal(parseDuracaoLembrete('abc'), null);

  let agoraMs = 1_000_000;
  const dados = pastaTemp('lemb-');
  const cfg = configDeTeste(dados);
  fs.mkdirSync(cfg.caminhos.dados, { recursive: true });
  const enviadas = [];
  const client = {
    channels: { fetch: async () => ({ isTextBased: () => true, send: async (o) => enviadas.push(o) }) },
  };
  const lembretes = new Lembretes({ arquivo: cfg.caminhos.lembretes, client, agora: () => agoraMs, log: silencioso });
  const { ctx } = contexto({ lembretes, config: cfg });

  const msg = await rodar('~lembrete 2m olhar o bolo', ctx, { autor: '123456789012345678' });
  assert.match(msg.chamadas[0].content, /Anotadinho/);

  // Simula reinício lendo do mesmo arquivo
  const lembretes2 = new Lembretes({ arquivo: cfg.caminhos.lembretes, client, agora: () => agoraMs, log: silencioso });
  assert.equal(lembretes2.lerTodos().length, 1);

  assert.equal(await lembretes2.verificar(), 0);
  agoraMs += 2 * 60_000 + 1;
  assert.equal(await lembretes2.verificar(), 1);
  assert.equal(enviadas.length, 1);
  assert.match(enviadas[0].content, /<@123456789012345678>/);
  assert.match(enviadas[0].content, /olhar o bolo/);
  assert.equal(lembretes2.lerTodos().length, 0);
});

test('Aniversários: ~remaniversario, contagem em ~datas e 29/02 em ano não bissexto', async () => {
  const { ctx } = contexto();
  ctx.aniversarios.registrar('123456789012345678', 29, 2);

  // 2026 não é bissexto -> 29/02 é incluído no dia 28/02
  assert.deepEqual(ctx.aniversarios.aniversariantesDe(28, 2, 2026), ['123456789012345678']);
  assert.deepEqual(ctx.aniversarios.aniversariantesDe(28, 2, 2024), []);
  assert.ok(diasAteAniversario(29, 2, new Date('2026-02-27T12:00:00Z')) === 1);

  const datas = await rodar('~datas', ctx);
  assert.match(datas.chamadas[0].content, /Próximo aniversário/);

  const semCargo = await rodar('~remaniversario <@123456789012345678>', ctx, { mencoes: ['123456789012345678'] });
  assert.match(semCargo.chamadas[0].content, /Só quem tem o cargo/);

  const comCargo = await rodar('~remaniversario <@123456789012345678>', ctx, {
    cargos: [CARGO],
    mencoes: ['123456789012345678'],
  });
  assert.match(comCargo.chamadas[0].content, /Removi/);
  assert.equal(ctx.aniversarios.consultar('123456789012345678'), null);
});

test('Aniversarios usa banco aniversarios.txt quando disponível', async () => {
  const dados = pastaTemp('aniv-b-');
  const cfg = configDeTeste(dados);
  fs.mkdirSync(cfg.caminhos.dados, { recursive: true });
  const enviadas = [];
  const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async (o) => enviadas.push(o) }) } };
  const aniv = new Aniversarios({ config: cfg, client, bancos: bancosReais(), log: silencioso });
  aniv.registrar('111222333444555666', 10, 5);
  await aniv.verificarEEnviar('2026-05-10', 10, 5, 6);
  assert.equal(enviadas.length, 1);
  assert.match(enviadas[0].content, /<@111222333444555666>/);
});

test('AdminSettings migra canal de despedida antigo (boas-vindas) para o canal próprio', () => {
  const dados = pastaTemp('desp-migra-');
  const cfg = configDeTeste(dados);
  fs.mkdirSync(cfg.caminhos.dados, { recursive: true });
  fs.writeFileSync(
    cfg.caminhos.adminConfig,
    JSON.stringify({
      despedida: { ativo: true, canalDespedidaId: '1165487224855474247' },
      boasVindas: { canalBoasVindasId: '1165487224855474247' },
    }),
  );
  const settings = new AdminSettings({ arquivo: cfg.caminhos.adminConfig, config: cfg, log: silencioso });
  assert.equal(settings.get().despedida.canalDespedidaId, '1165487226298318900');
  assert.equal(settings.get().boasVindas.canalBoasVindasId, '1165487224855474247');
});

test('darDespedida envia mensagem quando ativo e respeita desativação', async () => {
  const dados = pastaTemp('desp-');
  const cfg = configDeTeste(dados);
  fs.mkdirSync(cfg.caminhos.dados, { recursive: true });
  const settings = new AdminSettings({ arquivo: cfg.caminhos.adminConfig, config: cfg, log: silencioso });
  const enviadas = [];
  const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async (o) => enviadas.push(o) }) } };

  const ok = await darDespedida(
    { id: '777', displayName: 'Fulano', user: { id: '777', bot: false, username: 'fulano' } },
    { client, config: cfg, bancos: bancosReais(), log: silencioso, settings },
  );
  assert.equal(ok, true);
  assert.equal(enviadas.length, 1);

  settings.atualizar({ despedida: { ativo: false } });
  const off = await darDespedida(
    { id: '777', displayName: 'Fulano', user: { id: '777', bot: false, username: 'fulano' } },
    { client, config: cfg, bancos: bancosReais(), log: silencioso, settings },
  );
  assert.equal(off, false);
});

test('Menções: contextos extras (saudações, tristeza, jogos) e gatilhos customizados', async () => {
  const bancos = bancosReais();
  const BOT = '999999999999999999';

  assert.equal(escolherResposta(`<@${BOT}> oi tudo bem`, bancos).regra, 'saudacoes');
  assert.equal(escolherResposta(`<@${BOT}> tô muito triste hoje`, bancos).regra, 'tristeza');
  assert.equal(escolherResposta(`<@${BOT}> bora jogar valorant?`, bancos).regra, 'jogos');

  const { ctx } = contexto();
  ctx.settings = {
    get: () => ({
      geral: { troncoUserId: '846805378607218738' },
      gatilhosCustomizados: [{ id: '1', gatilho: 'pudim', tipo: 'texto', resposta: 'Amo pudim, @usuario!' }],
    }),
  };
  const msg = mensagem({ conteudo: `<@${BOT}> quero pudim`, autor: '123456789012345678' });
  await responderMencao(msg, ctx);
  assert.equal(msg.chamadas[0].content, 'Amo pudim, <@123456789012345678>!');
});

test('parseTempo/parseTrecho e comandos ~aleatorio, ~parar, ~sominfo, ~meusom e VoiceStateUpdate', async () => {
  assert.equal(parseTempo('1:15'), 75);
  assert.deepEqual(parseTrecho('0:05-0:15'), { inicio: 5, fim: 15 });
  assert.throws(() => parseTrecho('20-10'));

  const dados = pastaTemp('entrada-');
  const cfg = configDeTeste(dados);
  fs.mkdirSync(cfg.caminhos.dados, { recursive: true });
  const somEntrada = new SomEntradaStore({ arquivo: cfg.caminhos.meusom, log: silencioso });

  const tocados = [];
  let parou = 0;
  const voice = {
    estaNaCall: () => true,
    canalDeVozId: () => 'voz-1',
    ocupado: false,
    tocar: async (o) => tocados.push(o),
    pararSom: () => { parou++; return true; },
  };
  const sons = {
    lista: () => ['honk'],
    tem: (n) => n === 'honk',
    obter: (n) => (n === 'honk' ? { duracao: 2.5, autorId: '100000000000000001', adicionadoEm: '2026-12-25T10:00:00Z' } : null),
  };
  const { ctx } = contexto({ voice, sons, somEntrada, config: cfg });

  const info = await rodar('~sominfo honk', ctx);
  assert.match(info.chamadas[0].content, /2\.5s/);

  const meu = await rodar('~meusom honk', ctx, { autor: '123456789012345678' });
  assert.match(meu.chamadas[0].content, /~honk/);

  // Simula entrada na call via VoiceStateUpdate
  const entrou = await tratarMudancaVoz(
    { channelId: null },
    { channelId: 'voz-1', channel: { id: 'voz-1' }, guild: { id: '900' }, member: { id: '123456789012345678', user: { bot: false } } },
    ctx,
  );
  assert.equal(entrou, true);
  assert.equal(tocados.length, 1);

  await rodar('~aleatorio', ctx, { canalVoz: { id: 'voz-1' } });
  assert.equal(tocados.length, 2);

  const p = await rodar('~parar', ctx, { canalVoz: { id: 'voz-1' } });
  assert.equal(parou, 1);
  assert.match(p.chamadas[0].content, /Parei/);
});

test('prepararSom aceita recorte (inicio/fim) em áudio maior que maxSegundos', async () => {
  const { execFileSync } = require('node:child_process');
  const { ffmpeg } = require('../src/sounds/media');
  const dir = pastaTemp('trim-');
  const longo = path.join(dir, 'longo.wav');
  execFileSync(ffmpeg(), ['-nostdin', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', longo]);

  const outBase = path.join(dir, 'recorte');
  const r = await prepararSom(longo, outBase, { maxSegundos: 2, inicio: 1, fim: 2.5 });
  assert.ok(fs.existsSync(r.arquivo));
  assert.ok(r.duracao > 1 && r.duracao <= 2.1);
});
