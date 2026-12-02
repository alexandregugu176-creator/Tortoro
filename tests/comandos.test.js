'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tratar, lerComando } = require('../src/router');
const { mensagem, contexto } = require('./helpers');

const A = '100000000000000001';
const B = '200000000000000002';
const C = '300000000000000003';
const BOT = '999999999999999999';

const rodar = async (conteudo, ctx, extras = {}) => {
  const msg = mensagem({ conteudo, ...extras });
  await tratar(msg, ctx);
  return msg;
};

test('lerComando: não diferencia maiúsculas e separa argumentos', () => {
  assert.deepEqual(lerComando('~HELP', '~'), { nome: 'help', args: '' });
  assert.deepEqual(lerComando('~Escolhe a, b', '~'), { nome: 'escolhe', args: 'a, b' });
  assert.equal(lerComando('~ oi', '~'), null);
  assert.equal(lerComando('oi ~help', '~'), null);
});

test('bots, webhooks e DMs são ignorados', async () => {
  const { ctx } = contexto();
  const bot = await rodar('~bomdia', ctx, { bot: true });
  assert.equal(bot.chamadas.length, 0);
  const dm = mensagem({ conteudo: '~bomdia' });
  dm.guild = null;
  await tratar(dm, ctx);
  assert.equal(dm.chamadas.length, 0);
});

test('GUILD_ID configurado: ignora outro servidor', async () => {
  const { ctx } = contexto();
  ctx.config = { ...ctx.config, guildId: '555555555555555555' };
  const msg = await rodar('~bomdia', ctx);
  assert.equal(msg.chamadas.length, 0);
});

test('~help: apresenta, dá exemplos e indica ~sons', async () => {
  const { ctx } = contexto();
  const msg = await rodar('~help', ctx);
  const t = msg.chamadas[0].content;
  assert.match(t, /Totoro/);
  assert.match(t, /~sons/);
  assert.match(t, /~escolhe pizza, sushi, hambúrguer/);
  assert.match(t, /~honk/);
  assert.ok(t.length < 2000);
});

test('~bomdia marca quem chamou no canal; ~kenny responde só ao menino do bom dia', async () => {
  const { ctx } = contexto();
  const KENNY = '1196628008572813424';
  const b = await rodar('~bomdia', ctx, { autor: A });
  assert.equal(b.chamadas[0].tipo, 'send');
  assert.equal(b.chamadas[0].content, `Bom diaa, <@${A}>~! Espero que seu dia seja bem lindinho~ 🌸✨`);

  // Kenny pode usar o comando
  const k = await rodar('~KENNY', ctx, { autor: KENNY });
  assert.equal(k.chamadas[0].tipo, 'reply');
  assert.equal(k.chamadas[0].content, 'Bom diaa, menino do Bom Dia~! (｡•̀ᴗ-)✧🌸');

  // Outro usuário é barrado
  const impostor = await rodar('~kenny', ctx, { autor: A });
  assert.equal(impostor.chamadas[0].tipo, 'reply');
  assert.equal(impostor.chamadas[0].content, 'Você não é o menino do bom dia, baka!');
});

test('~bdtest dispara bomdia.enviarTeste, avisa se estiver em outro canal e apaga a mensagem do comando', async () => {
  let testes = 0;
  const { ctx } = contexto({
    bomdia: { enviarTeste: async () => { testes++; return 'ok'; } },
  });
  const outro = await rodar('~bdtest', ctx);
  assert.equal(testes, 1);
  assert.equal(outro.deletada, true);
  assert.match(outro.chamadas[0].content, /<#111111111111111111>/);

  // Mesmo canal do bomdia: envia sem poluir com aviso extra, e apaga o comando
  const mesmo = mensagem({ conteudo: '~bdtest' });
  mesmo.channelId = '111111111111111111';
  await tratar(mesmo, ctx);
  assert.equal(testes, 2);
  assert.equal(mesmo.deletada, true);
  assert.equal(mesmo.chamadas.length, 0);
});

test('~musica, ~ff e ~letra sorteiam dos bancos', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  assert.equal((await rodar('~musica', ctx)).chamadas[0].content, 'Acho que vc deveria ouvir **Rock** hoje, nya~ ♪(´▽｀)');
  assert.match((await rodar('~ff', ctx)).chamadas[0].content, /hipopótamo/);
  const letra = (await rodar('~letra', ctx)).chamadas[0].content;
  assert.match(letra, /KARNIVAL$/);
});

test('comandos de banco (~musica, ~ff, ~letra, ~elogiar) não repetem as 2 últimas respostas', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const r1 = (await rodar('~ff', ctx)).chamadas[0].content;
  const r2 = (await rodar('~ff', ctx)).chamadas[0].content;
  const r3 = (await rodar('~ff', ctx)).chamadas[0].content;
  assert.equal(new Set([r1, r2, r3]).size, 3);
});

test('~letra mantém as quebras de linha', async () => {
  const { ctx } = contexto({ rnd: () => 4.5 / 31 });
  const t = (await rodar('~letra', ctx)).chamadas[0].content;
  assert.match(t, /\n/);
  assert.match(t, /- Weezer$/);
});

test('~escolhe: vírgula como separador, mínimo de duas opções não vazias', async () => {
  const { ctx } = contexto({ rnd: () => 0.99 });
  assert.equal((await rodar('~escolhe pizza, sushi, hambúrguer', ctx)).chamadas[0].content, 'Eto... eu escolho: **hambúrguer**~! ✨');
  assert.match((await rodar('~escolhe pizza', ctx)).chamadas[0].content, /pelo menos duas opções/);
  assert.match((await rodar('~escolhe pizza, , ', ctx)).chamadas[0].content, /pelo menos duas opções/);
  assert.match((await rodar('~escolhe', ctx)).chamadas[0].content, /pelo menos duas opções/);
  // sem vírgula: espaço não separa
  assert.match((await rodar('~escolhe pizza sushi', ctx)).chamadas[0].content, /pelo menos duas opções/);
});

test('~escolhe: @everyone e cargos são neutralizados e nada é pingado', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const msg = await rodar('~escolhe @everyone, @here', ctx);
  const c = msg.chamadas[0];
  assert.ok(!c.content.includes('@everyone'));
  assert.deepEqual(c.allowedMentions.parse, []);
  const r = await rodar('~escolhe <@&123456789012345678>, b', ctx);
  assert.ok(!r.chamadas[0].content.includes('<@&'));
});

test('~elogiar: exatamente um alvo; combina modelo e expressão e apaga o comando', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const ok = await rodar(`~elogiar <@${B}>`, ctx, { mencoes: [B] });
  assert.equal(ok.chamadas[0].content, `<@${B}>, hoje você tá muito Abençoado!`);
  assert.deepEqual(ok.chamadas[0].allowedMentions.users, [B]);
  assert.equal(ok.deletada, true);

  const zero = await rodar('~elogiar', ctx);
  assert.match(zero.chamadas[0].content, /exatamente uma pessoa/);
  assert.equal(zero.deletada, false);
  const dois = await rodar(`~elogiar <@${B}> <@${C}>`, ctx, { mencoes: [B, C] });
  assert.match(dois.chamadas[0].content, /exatamente uma pessoa/);
  assert.equal(dois.deletada, false);
});

test('~elogiar: marcar o próprio autor ou um bot passa', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const eu = await rodar(`~elogiar <@${A}>`, ctx, { autor: A, mencoes: [A] });
  assert.match(eu.chamadas[0].content, new RegExp(`<@${A}>`));
  const bot = await rodar(`~elogiar <@${BOT}>`, ctx, { mencoes: [{ id: BOT, bot: true }] });
  assert.match(bot.chamadas[0].content, new RegExp(`<@${BOT}>`));
});

test('~xingar: sem marcação ou com mais de uma, mostra o uso e não xinga', async () => {
  const { ctx } = contexto();
  const zero = await rodar('~xingar', ctx);
  assert.match(zero.chamadas[0].content, /exatamente uma pessoa/);
  const dois = await rodar(`~xingar <@${B}> <@${C}>`, ctx, { mencoes: [B, C] });
  assert.match(dois.chamadas[0].content, /exatamente uma pessoa/);
  assert.ok(![...zero.chamadas, ...dois.chamadas].some((c) => c.tipo === 'send'));
});

test('~xingar: frase com xingamento sorteado, menção só ao alvo e apaga o comando', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const msg = await rodar(`~xingar <@${B}>`, ctx, { mencoes: [B] });
  assert.equal(msg.chamadas[0].content, `Olha só quem chegou: <@${B}>, o maior Bobalhão do servidor.`);
  assert.deepEqual(msg.chamadas[0].allowedMentions.users, [B]);
  assert.equal(msg.deletada, true);
});

test('~xingar: 1 por minuto por pessoa e 1 a cada 3 minutos por alvo', async () => {
  const { ctx, relogio } = contexto();
  const xingar = (autor, alvo) => rodar(`~xingar <@${alvo}>`, ctx, { autor, mencoes: [alvo] });

  assert.equal((await xingar(A, B)).chamadas[0].tipo, 'send');

  // mesma pessoa, outro alvo, logo em seguida: bloqueado pelo limite por pessoa
  const bloqueadoAutor = await xingar(A, C);
  assert.equal(bloqueadoAutor.chamadas[0].tipo, 'reply');
  assert.match(bloqueadoAutor.chamadas[0].content, /Calma aí/);

  // outra pessoa, mesmo alvo: bloqueado pelo limite por alvo (mesmo que o remetente mude)
  const bloqueadoAlvo = await xingar(C, B);
  assert.equal(bloqueadoAlvo.chamadas[0].tipo, 'reply');
  assert.match(bloqueadoAlvo.chamadas[0].content, /já foi alvo/);

  // outra pessoa, outro alvo: livre
  assert.equal((await xingar(C, A)).chamadas[0].tipo, 'send');

  // 1 minuto depois, A pode xingar outro alvo, mas B continua protegido por 3 min
  relogio.avancar(61_000);
  assert.equal((await xingar(A, C)).chamadas[0].tipo, 'send');
  assert.equal((await xingar(A, B)).chamadas[0].tipo, 'reply');
  relogio.avancar(3 * 60_000);
  assert.equal((await xingar(B, B)).chamadas[0].tipo, 'send');
});

test('~xingar bloqueado não gasta o limite', async () => {
  const { ctx, relogio } = contexto();
  const xingar = (autor, alvo) => rodar(`~xingar <@${alvo}>`, ctx, { autor, mencoes: [alvo] });
  await xingar(A, B);
  await xingar(A, B); // bloqueado
  relogio.avancar(3 * 60_000 + 1000); // 3 min após o primeiro (não do segundo)
  assert.equal((await xingar(A, B)).chamadas[0].tipo, 'send');
});

test('~implicar sem texto: DM "está te chamando" e apaga o comando', async () => {
  const { ctx } = contexto();
  const msg = await rodar(`~implicar <@${B}>`, ctx, { autor: A, nome: 'Lekk', mencoes: [B] });
  assert.equal(msg.usuarios.get(B).enviadas[0].content, 'Oii~! Lekk está te chamando, nya~! 🌸');
  assert.equal(msg.chamadas.length, 1);
  assert.equal(msg.chamadas[0].tipo, 'reply');
  assert.equal(msg.deletada, true);
});

test('~implicar com texto: DM "mandou dizer que ..."', async () => {
  const { ctx } = contexto();
  const msg = await rodar(`~implicar <@${B}> vem jogar @everyone`, ctx, { nome: 'Lekk', mencoes: [B] });
  const dm = msg.usuarios.get(B).enviadas[0];
  assert.equal(dm.content, 'Oii~! Lekk mandou dizer que vem jogar @​everyone ✨');
  assert.deepEqual(dm.allowedMentions, { parse: [] });
  assert.equal(msg.deletada, true);
});

test('~implicar: exatamente um destinatário e até 300 caracteres', async () => {
  const { ctx } = contexto();
  assert.match((await rodar('~implicar', ctx)).chamadas[0].content, /exatamente uma pessoa/);
  const dois = await rodar(`~implicar <@${B}> <@${C}> oi`, ctx, { mencoes: [B, C] });
  assert.match(dois.chamadas[0].content, /exatamente uma pessoa/);

  const ok = await rodar(`~implicar <@${B}> ${'a'.repeat(300)}`, ctx, { mencoes: [B] });
  assert.equal(ok.usuarios.get(B).enviadas.length, 1);
  const longo = await rodar(`~implicar <@${C}> ${'a'.repeat(301)}`, ctx, { mencoes: [C], autor: B });
  assert.match(longo.chamadas[0].content, /no máximo 300/);
  assert.equal(longo.usuarios.get(C).enviadas.length, 0);
});

test('~implicar: 1 DM por minuto por remetente e 1 a cada 5 minutos por destinatário', async () => {
  const { ctx, relogio } = contexto();
  const implicar = (autor, alvo) => rodar(`~implicar <@${alvo}> oi`, ctx, { autor, mencoes: [alvo] });
  const enviou = (m, alvo) => m.usuarios.get(alvo).enviadas.length === 1;

  assert.ok(enviou(await implicar(A, B), B));
  const mesmoRemetente = await implicar(A, C);
  assert.ok(!enviou(mesmoRemetente, C));
  assert.match(mesmoRemetente.chamadas[0].content, /Calma aí/);

  const mesmoDestinatario = await implicar(C, B); // remetente mudou, destinatário não
  assert.ok(!enviou(mesmoDestinatario, B));

  relogio.avancar(61_000);
  assert.ok(enviou(await implicar(A, C), C));
  relogio.avancar(5 * 60_000);
  assert.ok(enviou(await implicar(C, B), B));
});

test('~implicar: DM fechada avisa no canal sem expor o texto e não gasta o limite', async () => {
  const { ctx } = contexto();
  const fechada = { id: B, send: async () => { throw Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }); } };
  const msg = await rodar(`~implicar <@${B}> segredo importante`, ctx, { mencoes: [fechada] });
  assert.equal(msg.chamadas.length, 1);
  assert.match(msg.chamadas[0].content, /não consegui mandar a DM/i);
  assert.ok(!msg.chamadas[0].content.includes('segredo'));
  assert.equal(msg.deletada, true);

  // tentar de novo logo em seguida não é barrado por cooldown
  const outra = await rodar(`~implicar <@${B}> oi`, ctx, { mencoes: [{ id: B }] });
  assert.match(outra.chamadas[0].content, /mandei a DM/i);
});

test('comando desconhecido que não é som: silêncio', async () => {
  const { ctx } = contexto();
  const msg = await rodar('~naoexiste', ctx);
  assert.equal(msg.chamadas.length, 0);
});

test('erro inesperado vira aviso genérico, sem vazar detalhes', async () => {
  const { ctx } = contexto();
  ctx.bancos = { get: () => { throw new Error('segredo interno'); } };
  const msg = await rodar('~ff', ctx);
  assert.match(msg.chamadas[0].content, /deu algum probleminha/i);
  assert.ok(!msg.chamadas[0].content.includes('segredo'));
});

test('mensagem de menção ao Totoro passa pelo roteador; comando com menção ao Totoro não', async () => {
  const { ctx } = contexto({ rnd: () => 0 });
  const mencao = await rodar(`<@${BOT}>`, ctx, { autor: A });
  assert.match(mencao.chamadas[0].content, new RegExp(`<@${A}>`));
  const KENNY = '1196628008572813424';
  const cmd = await rodar(`~kenny <@${BOT}>`, ctx, { autor: KENNY });
  assert.equal(cmd.chamadas.length, 1);
  assert.equal(cmd.chamadas[0].content, 'Bom diaa, menino do Bom Dia~! (｡•̀ᴗ-)✧🌸');
});


test('~aniversario registra data de aniversário', async () => {
  const { ctx } = contexto();
  const ok = await rodar(`~aniversario <@${B}> 25/12`, ctx, { mencoes: [B] });
  assert.match(ok.chamadas[0].content, /25\/12/);
  assert.match(ok.chamadas[0].content, /Prontinho/);
  assert.deepEqual(ok.chamadas[0].allowedMentions.users, [B]);
  assert.deepEqual(ctx.aniversarios.consultar(B), { dia: 25, mes: 12 });
});

test('~aniversario rejeita data inválida', async () => {
  const { ctx } = contexto();
  const ruim = await rodar(`~aniversario <@${B}> 32/13`, ctx, { mencoes: [B] });
  assert.match(ruim.chamadas[0].content, /não parece válida/);
});

test('~aniversario rejeita sem alvo ou sem data', async () => {
  const { ctx } = contexto();
  const semAlvo = await rodar('~aniversario 25/12', ctx);
  assert.match(semAlvo.chamadas[0].content, /Use assim/);
  const semData = await rodar(`~aniversario <@${B}>`, ctx, { mencoes: [B] });
  assert.match(semData.chamadas[0].content, /Use assim/);
});

test('~datas lista aniversários ordenados ou avisa quando vazio', async () => {
  const { ctx } = contexto();
  const vazio = await rodar('~datas', ctx);
  assert.match(vazio.chamadas[0].content, /Ainda não tenho nenhum aniversário salvo/);

  ctx.aniversarios.registrar(B, 25, 12);
  ctx.aniversarios.registrar(A, 5, 3);
  const lista = await rodar('~datas', ctx);
  const texto = lista.chamadas[0].content;
  assert.match(texto, /`05\/03` – <@100000000000000001>/);
  assert.match(texto, /`25\/12` – <@200000000000000002>/);
  assert.ok(texto.indexOf('05/03') < texto.indexOf('25/12'));
  assert.deepEqual(lista.chamadas[0].allowedMentions.users, []);
});
