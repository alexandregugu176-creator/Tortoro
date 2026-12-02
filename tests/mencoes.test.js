'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { escolherResposta, mencaoDireta, temGatilhoDeAmor, responderMencao } = require('../src/mencoes');
const { bancosReais, mensagem, contexto } = require('./helpers');

const BOT = '999999999999999999';
const bancos = bancosReais();
const m = (texto) => `<@${BOT}> ${texto}`;

test('regra 1: só a menção sorteia do MSozinho', () => {
  assert.equal(escolherResposta(`<@${BOT}>`, bancos).regra, 'sozinho');
  assert.equal(escolherResposta(`  <@!${BOT}>  `, bancos).regra, 'sozinho');
  const r = escolherResposta(`<@${BOT}>`, bancos);
  assert.ok(bancos.get('msozinho').includes(r.texto));
});

test('regra 2: gatilho de amor vem antes de pergunta', () => {
  for (const t of ['eu te amo', 'Te adoro!', 'gosto de você', 'gosto de vc', 'TE AMOOOO', 'eu te amo, sabia?', 'amo vc <3']) {
    const r = escolherResposta(m(t), bancos);
    assert.equal(r.regra, 'amor', t);
    assert.ok(bancos.get('p_chaves').amor.includes(r.texto));
  }
});

test('regra 3: pergunta (com ?) sem gatilho de amor', () => {
  const r = escolherResposta(m('vai chover hoje?'), bancos);
  assert.equal(r.regra, 'pergunta');
  assert.ok(bancos.get('p_chaves').perguntas.includes(r.texto));
});

test('regra 4: o resto sorteia só de Afirmações (sem mistura com MSozinho)', () => {
  const r = escolherResposta(m('hoje o dia tá feio'), bancos);
  assert.equal(r.regra, 'afirmacao');
  assert.ok(bancos.get('p_chaves').afirmacoes.includes(r.texto));
});

test('gatilhos: palavras inteiras, sem falso positivo no meio de palavras', () => {
  const g = bancos.get('gatilhos_amor').normalizados;
  assert.equal(temGatilhoDeAmor('estamos amorosos', g), false);
  assert.equal(temGatilhoDeAmor('programa te amorfo', g), false);
  assert.equal(temGatilhoDeAmor('você sabe que eu te amo né', g), true);
});

test('só menção direta conta: cargo, @everyone e ping de resposta ficam de fora', () => {
  assert.equal(mencaoDireta(`<@${BOT}> oi`, BOT), true);
  assert.equal(mencaoDireta(`<@!${BOT}> oi`, BOT), true);
  assert.equal(mencaoDireta('@everyone oi', BOT), false);
  assert.equal(mencaoDireta('<@&123456789012345678> oi', BOT), false);
  assert.equal(mencaoDireta('<@111111111111111111> oi', BOT), false);
});

test('responderMencao: marca quem chamou quando a resposta tem @usuario, sem pingar mais ninguém', async () => {
  const { ctx } = contexto({ rnd: () => 0 }); // 1ª entrada do MSozinho: "Oi, @usuario!"
  const msg = mensagem({ conteudo: `<@${BOT}>`, autor: '123456789012345678' });
  assert.equal(await responderMencao(msg, ctx), true);
  const [c] = msg.chamadas;
  assert.equal(c.content, 'Oi, <@123456789012345678>!');
  assert.deepEqual(c.allowedMentions.users, ['123456789012345678']);
  assert.deepEqual(c.allowedMentions.parse, []);
});

test('responderMencao: resposta sem @usuario não marca ninguém', async () => {
  const { ctx } = contexto({ rnd: () => 0.99 });
  const msg = mensagem({ conteudo: m('blz?') });
  await responderMencao(msg, ctx);
  assert.deepEqual(msg.chamadas[0].allowedMentions.users, []);
});

test('mensagem sem menção ao Totoro é ignorada', async () => {
  const { ctx } = contexto();
  const msg = mensagem({ conteudo: 'oi pessoal' });
  assert.equal(await responderMencao(msg, ctx), false);
  assert.equal(msg.chamadas.length, 0);
});

test('recurso secreto: usuário 846805378607218738 perguntando com "down"', async () => {
  const TRONCO = '846805378607218738';
  const { ctx } = contexto();

  const msg = mensagem({ conteudo: m('o server tá DOWN?'), autor: TRONCO });
  assert.equal(await responderMencao(msg, ctx), true);
  assert.equal(msg.chamadas[0].content, 'Vai se fuder tronco seu maldito');

  const semPergunta = mensagem({ conteudo: m('o server tá down'), autor: TRONCO });
  await responderMencao(semPergunta, ctx);
  assert.notEqual(semPergunta.chamadas[0].content, 'Vai se fuder tronco seu maldito');

  const palavraParecida = mensagem({ conteudo: m('posso fazer download?'), autor: TRONCO });
  await responderMencao(palavraParecida, ctx);
  assert.notEqual(palavraParecida.chamadas[0].content, 'Vai se fuder tronco seu maldito');

  const outroUsuario = mensagem({ conteudo: m('tá down?'), autor: '123456789012345678' });
  await responderMencao(outroUsuario, ctx);
  assert.notEqual(outroUsuario.chamadas[0].content, 'Vai se fuder tronco seu maldito');
});

test('menções não repetem as 2 últimas respostas do mesmo banco', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const respostas = [];
  for (let i = 0; i < 3; i++) {
    const msg = mensagem({ conteudo: m('vai chover?'), autor: '123456789012345678' });
    await responderMencao(msg, ctx);
    respostas.push(msg.chamadas[0].content);
  }
  assert.equal(new Set(respostas).size, 3);
});

test('responder a uma mensagem do Totoro usa as mesmas regras de menção (com ou sem ping)', async () => {
  const { ctx } = contexto({ rnd: () => 0 });

  // Reply com ping (mentions.repliedUser)
  const comPing = mensagem({ conteudo: 'amo-te', autor: '123456789012345678', repliedUser: { id: BOT } });
  assert.equal(await responderMencao(comPing, ctx), true);
  assert.ok(bancos.get('p_chaves').amor.includes(comPing.chamadas[0].content));

  // Reply sem ping (via fetchReference) com pergunta
  const semPing = mensagem({
    conteudo: 'vai chover hoje?',
    autor: '123456789012345678',
    referencia: 'msg-bot-1',
    respondida: { author: { id: BOT } },
  });
  assert.equal(await responderMencao(semPing, ctx), true);
  assert.ok(bancos.get('p_chaves').perguntas.includes(semPing.chamadas[0].content));

  // Reply vazio -> MSozinho
  const replyVazio = mensagem({
    conteudo: '',
    autor: '123456789012345678',
    referencia: 'msg-bot-2',
    respondida: { author: { id: BOT } },
  });
  assert.equal(await responderMencao(replyVazio, ctx), true);
  assert.equal(replyVazio.chamadas[0].content, 'Oi, <@123456789012345678>!');

  // Reply ao tronco com "down?" -> recurso secreto
  const replyTronco = mensagem({
    conteudo: 'o server tá down?',
    autor: '846805378607218738',
    repliedUser: { id: BOT },
  });
  assert.equal(await responderMencao(replyTronco, ctx), true);
  assert.equal(replyTronco.chamadas[0].content, 'Vai se fuder tronco seu maldito');

  // Reply para outro usuário (não é o Totoro) -> ignorado
  const outro = mensagem({
    conteudo: 'oi tudo bem?',
    autor: '123456789012345678',
    referencia: 'msg-outro',
    respondida: { author: { id: '555555555555555555' } },
  });
  assert.equal(await responderMencao(outro, ctx), false);
  assert.equal(outro.chamadas.length, 0);
});
