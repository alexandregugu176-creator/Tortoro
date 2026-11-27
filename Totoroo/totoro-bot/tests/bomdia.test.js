'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { BomDiaAutomatico, partesNoFuso, devoEnviar, escolherMensagem } = require('../src/bomdia');
const { bancosReais, configDeTeste, pastaTemp, silencioso } = require('./helpers');

const FUSO = 'America/Sao_Paulo';
const CARGO_BOMDIA = '1289356378430902395';
// Horário de Brasília = UTC-3 (sem horário de verão desde 2019)
const brt = (iso) => new Date(`${iso}-03:00`);

test('partesNoFuso: usa Brasília, não o fuso do servidor', () => {
  assert.deepEqual(partesNoFuso(new Date('2026-11-27T08:59:59Z'), FUSO), { dia: '2026-11-27', hora: 5, minuto: 59 });
  assert.deepEqual(partesNoFuso(new Date('2026-11-27T09:00:00Z'), FUSO), { dia: '2026-11-27', hora: 6, minuto: 0 });
  // virada do dia: 02:30 UTC ainda é "ontem" em Brasília
  assert.deepEqual(partesNoFuso(new Date('2026-11-27T02:30:00Z'), FUSO), { dia: '2026-11-26', hora: 23, minuto: 30 });
  // meia-noite não vira "24"
  assert.equal(partesNoFuso(new Date('2026-11-27T03:00:00Z'), FUSO).hora, 0);
});

test('devoEnviar: só a partir das 6h e uma vez por dia', () => {
  const estado = { ultimoDia: '2026-11-26' };
  assert.equal(devoEnviar({ dia: '2026-11-27', hora: 5, minuto: 59 }, estado, 6), false);
  assert.equal(devoEnviar({ dia: '2026-11-27', hora: 6, minuto: 0 }, estado, 6), true);
  assert.equal(devoEnviar({ dia: '2026-11-27', hora: 14, minuto: 0 }, estado, 6), true); // voltou atrasado
  assert.equal(devoEnviar({ dia: '2026-11-27', hora: 14, minuto: 0 }, { ultimoDia: '2026-11-27' }, 6), false);
  assert.equal(devoEnviar({ dia: '2026-11-27', hora: 6, minuto: 0 }, {}, 6), true);
});

test('escolherMensagem: nunca repete a última; se ela sumiu do banco, sorteia normal', () => {
  const banco = ['a', 'b', 'c'];
  for (let i = 0; i < 50; i++) assert.notEqual(escolherMensagem(banco, 'b'), 'b');
  assert.ok(banco.includes(escolherMensagem(banco, 'removida-do-banco')));
  assert.ok(banco.includes(escolherMensagem(banco, undefined)));
  assert.equal(escolherMensagem(['x', 'x'], 'x'), 'x'); // degenerado: não trava
});

function montar({ agora, canal, estadoInicial } = {}) {
  const dados = pastaTemp('dados-');
  const config = configDeTeste(dados);
  fs.mkdirSync(config.caminhos.dados, { recursive: true });
  if (estadoInicial) fs.writeFileSync(config.caminhos.estado, JSON.stringify(estadoInicial));
  const enviados = [];
  const canalPadrao = { isTextBased: () => true, send: async (o) => enviados.push(o) };
  const relogio = { t: agora };
  const bomdia = new BomDiaAutomatico({
    client: { channels: { fetch: async () => canal ?? canalPadrao } },
    bancos: bancosReais(),
    config,
    agora: () => relogio.t,
    log: silencioso,
    esperaAposFalhaMs: 60_000,
  });
  return { bomdia, enviados, relogio, config };
}

const lerEstado = (config) => JSON.parse(fs.readFileSync(config.caminhos.estado, 'utf8'));

test('antes das 6h não envia; às 6h envia e grava o estado', async () => {
  const { bomdia, enviados, relogio, config } = montar({ agora: brt('2026-11-27T05:59:00') });
  assert.equal(await bomdia.verificar(), false);
  assert.equal(enviados.length, 0);

  relogio.t = brt('2026-11-27T06:00:00');
  assert.equal(await bomdia.verificar(), true);
  assert.equal(enviados.length, 1);
  assert.deepEqual(enviados[0].allowedMentions, { parse: [], roles: [CARGO_BOMDIA] });
  const estado = lerEstado(config);
  assert.equal(estado.ultimoDia, '2026-11-27');
  assert.equal(enviados[0].content, `<@&${CARGO_BOMDIA}>\n${estado.ultimaMensagem}`);
});

test('não envia duas vezes no mesmo dia, mesmo depois de reiniciar (estado em arquivo)', async () => {
  const a = montar({ agora: brt('2026-11-27T06:00:30') });
  await a.bomdia.verificar();
  assert.equal(a.enviados.length, 1);

  // "reinício": nova instância lendo o mesmo estado
  const novo = new BomDiaAutomatico({
    client: { channels: { fetch: async () => ({ isTextBased: () => true, send: async (o) => a.enviados.push(o) }) } },
    bancos: bancosReais(),
    config: a.config,
    agora: () => brt('2026-11-27T12:00:00'),
    log: silencioso,
  });
  assert.equal(await novo.verificar(), false);
  assert.equal(a.enviados.length, 1);
});

test('bot offline às 6h: ao voltar mais tarde envia só o bom dia de hoje (dias perdidos não acumulam)', async () => {
  const { bomdia, enviados, config } = montar({
    agora: brt('2026-11-27T15:00:00'),
    estadoInicial: { ultimoDia: '2026-11-22', ultimaMensagem: 'qualquer' }, // 5 dias sem enviar
  });
  assert.equal(await bomdia.verificar(), true);
  assert.equal(await bomdia.verificar(), false);
  assert.equal(enviados.length, 1);
  assert.equal(lerEstado(config).ultimoDia, '2026-11-27');
});

test('não repete as duas últimas mensagens enviadas (inclusive entre reinícios)', async () => {
  const banco = bancosReais().get('bomdia');
  for (let i = 0; i < 30; i++) {
    const ultima1 = banco[i % banco.length];
    const ultima2 = banco[(i + 1) % banco.length];
    const { bomdia, enviados } = montar({
      agora: brt('2026-11-27T06:00:00'),
      estadoInicial: { ultimoDia: '2026-11-26', ultimaMensagem: ultima2, ultimasMensagens: [ultima1, ultima2] },
    });
    await bomdia.verificar();
    assert.notEqual(enviados[0].content, `<@&${CARGO_BOMDIA}>\n${ultima1}`);
    assert.notEqual(enviados[0].content, `<@&${CARGO_BOMDIA}>\n${ultima2}`);
  }
});

test('falha no envio: não grava estado e tenta de novo depois da espera', async () => {
  let falhar = true;
  const enviados = [];
  const canal = {
    isTextBased: () => true,
    send: async (o) => {
      if (falhar) throw new Error('sem permissão');
      enviados.push(o);
    },
  };
  const { bomdia, relogio, config } = montar({ agora: brt('2026-11-27T06:00:00'), canal });
  assert.equal(await bomdia.verificar(), false);
  assert.equal(fs.existsSync(config.caminhos.estado), false);

  relogio.t = brt('2026-11-27T06:00:20'); // ainda dentro da espera
  falhar = false;
  assert.equal(await bomdia.verificar(), false);

  relogio.t = brt('2026-11-27T06:01:30');
  assert.equal(await bomdia.verificar(), true);
  assert.equal(enviados.length, 1);
});

test('estado corrompido é tratado como vazio', async () => {
  const { bomdia, enviados, config } = montar({ agora: brt('2026-11-27T07:00:00') });
  fs.writeFileSync(config.caminhos.estado, '{isso não é json');
  assert.equal(await bomdia.verificar(), true);
  assert.equal(enviados.length, 1);
});

test('canal que não é de texto: erro registrado, nada enviado', async () => {
  const { bomdia, config } = montar({ agora: brt('2026-11-27T07:00:00'), canal: { isTextBased: () => false } });
  assert.equal(await bomdia.verificar(), false);
  assert.equal(fs.existsSync(config.caminhos.estado), false);
});

test('mensagem do bom dia árabe/acentuada sai intacta', async () => {
  const { bomdia, enviados } = montar({ agora: brt('2026-11-27T07:00:00') });
  const bancos = bancosReais();
  bomdia.rnd = () => 0.999; // última entrada do banco (a em árabe)
  await bomdia.verificar();
  assert.equal(enviados[0].content, `<@&${CARGO_BOMDIA}>\n${bancos.get('bomdia').at(-1)}`);
  assert.match(enviados[0].content, /[؀-ۿ]/);
});

test('enviarTeste (~bdtest) envia como se fosse 6h sem bloquear o agendamento do dia', async () => {
  const { bomdia, enviados, config } = montar({ agora: brt('2026-11-27T04:00:00') });
  await bomdia.enviarTeste();
  assert.equal(enviados.length, 1);
  assert.deepEqual(enviados[0].allowedMentions, { parse: [], roles: [CARGO_BOMDIA] });
  assert.match(enviados[0].content, new RegExp(`^<@&${CARGO_BOMDIA}>\\n`));
  const estado = lerEstado(config);
  assert.equal(estado.ultimoDia, undefined);
  assert.equal(estado.ultimasMensagens.length, 1);

  // Não repete as 2 últimas em testes seguidos
  await bomdia.enviarTeste();
  await bomdia.enviarTeste();
  assert.equal(new Set(enviados.map((e) => e.content)).size, 3);
});
