'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { VoiceManager, MSG_SAIDA } = require('../src/sounds/voice');
const { pastaTemp, silencioso } = require('./helpers');

/** @discordjs/voice falso, só com o que o VoiceManager usa. */
function criarLib() {
  const lib = {
    VoiceConnectionStatus: { Ready: 'ready', Disconnected: 'disconnected', Destroyed: 'destroyed', Signalling: 'signalling', Connecting: 'connecting' },
    AudioPlayerStatus: { Idle: 'idle', Playing: 'playing' },
    StreamType: { OggOpus: 'ogg/opus', Arbitrary: 'arbitrary' },
    conexoes: [],
    recursos: [],
    jogador: null,
    falharEntrada: false,
    joinVoiceChannel(opts) {
      const c = new EventEmitter();
      c.opts = opts;
      c.state = { status: 'ready' };
      c.subscribe = () => {};
      c.destroy = () => {
        c.state = { status: 'destroyed' };
        c.emit('destroyed');
      };
      lib.conexoes.push(c);
      return c;
    },
    async entersState(conexao) {
      if (lib.falharEntrada) throw new Error('timeout');
      return conexao;
    },
    createAudioPlayer() {
      const p = new EventEmitter();
      p.state = { status: 'idle' };
      p.mudar = (novo) => {
        const antigo = p.state;
        p.state = { status: novo };
        p.emit('stateChange', antigo, p.state);
      };
      p.play = (recurso) => {
        lib.recursos.push(recurso);
        p.mudar('playing');
      };
      p.stop = () => {
        if (p.state.status !== 'idle') p.mudar('idle');
      };
      lib.jogador = p;
      return p;
    },
    createAudioResource(fluxo, opts) {
      fluxo.on?.('error', () => {});
      return { opts };
    },
  };
  return lib;
}

function montar(extra = {}) {
  const dir = pastaTemp('voz-');
  fs.writeFileSync(path.join(dir, 'honk.ogg'), 'x');
  fs.writeFileSync(path.join(dir, 'beep.wav'), 'x');
  const sons = { caminho: (n) => (['honk', 'beep'].includes(n) ? path.join(dir, n === 'honk' ? 'honk.ogg' : 'beep.wav') : null) };
  const lib = criarLib();
  const vm = new VoiceManager({ sons, lib, idleMs: 60, limiteTocarMs: 500, log: silencioso, ...extra });
  const avisos = [];
  const canalTexto = { send: async (o) => avisos.push(o) };
  const guild = { id: 'g1', voiceAdapterCreator: () => ({}) };
  const canalVoz = (id = 'v1', extras = {}) => ({ id, ...extras });
  return { vm, lib, avisos, canalTexto, guild, canalVoz };
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

test('toca um som: entra na call, usa Ogg/Opus e termina quando o player fica ocioso', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(10);
  assert.equal(vm.tocandoAgora, 'honk');
  assert.equal(lib.conexoes[0].opts.channelId, 'v1');
  assert.equal(lib.conexoes[0].opts.selfDeaf, true);
  assert.equal(lib.recursos[0].opts.inputType, 'ogg/opus');
  lib.jogador.stop();
  await p;
  assert.equal(vm.tocandoAgora, null);
  assert.equal(vm.estaNaCall(), true);
  vm.sair();
});

test('arquivo .wav usa entrada genérica (ffmpeg)', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'beep', canalTexto });
  await espera(10);
  assert.equal(lib.recursos[0].opts.inputType, 'arbitrary');
  lib.jogador.stop();
  await p;
  vm.sair();
});

test('sem fila: pedido durante a reprodução é recusado e NÃO interrompe o som atual', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(10);
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz(), nome: 'beep', canalTexto }), /Já estou tocando/);
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz('v2'), nome: 'beep', canalTexto }), /Já estou tocando/);
  assert.equal(lib.recursos.length, 1);
  assert.equal(vm.tocandoAgora, 'honk');
  assert.equal(lib.jogador.state.status, 'playing');
  lib.jogador.stop();
  await p;
  vm.sair();
});

test('pedidos simultâneos: só um entra, mesmo antes da conexão ficar pronta', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  const a = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  const b = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'beep', canalTexto });
  await assert.rejects(b, /Já estou tocando/);
  await espera(10);
  lib.jogador.stop();
  await a;
  vm.sair();
});

test('depois de terminar, aceita novo pedido na mesma conexão (e muda de canal se preciso)', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  let p = vm.tocar({ guild, canalVoz: canalVoz('v1'), nome: 'honk', canalTexto });
  await espera(5);
  lib.jogador.stop();
  await p;
  p = vm.tocar({ guild, canalVoz: canalVoz('v1'), nome: 'beep', canalTexto });
  await espera(5);
  assert.equal(lib.conexoes.length, 1, 'reaproveita a conexão');
  lib.jogador.stop();
  await p;

  p = vm.tocar({ guild, canalVoz: canalVoz('v2'), nome: 'honk', canalTexto });
  await espera(5);
  assert.equal(lib.conexoes.length, 2, 'ocioso: vai para a call de quem pediu');
  assert.equal(lib.conexoes[1].opts.channelId, 'v2');
  lib.jogador.stop();
  await p;
  vm.sair();
});

test('2 minutos sem tocar: sai da call e avisa no canal do último pedido reproduzido', async () => {
  const { vm, lib, guild, canalVoz, avisos } = montar();
  const canalA = { send: async (o) => avisos.push({ de: 'A', ...o }) };
  const canalB = { send: async (o) => avisos.push({ de: 'B', ...o }) };

  let p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto: canalA });
  await espera(5);
  lib.jogador.stop();
  await p;
  p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'beep', canalTexto: canalB });
  await espera(5);
  lib.jogador.stop();
  await p;

  await espera(120); // idleMs = 60 no teste
  assert.equal(vm.estaNaCall(), false);
  assert.equal(lib.conexoes[0].state.status, 'destroyed');
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].de, 'B');
  assert.equal(avisos[0].content, MSG_SAIDA);
  assert.equal(MSG_SAIDA, 'Fiquei sozinho por aqui… vou indo embora, tchauzinho~ (｡•́︿•̀｡)');
});

test('o tempo de inatividade conta a partir do fim do som e reinicia a cada novo som', async () => {
  const { vm, lib, guild, canalVoz, canalTexto, avisos } = montar();
  let p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(5);
  lib.jogador.stop();
  await p;
  await espera(40); // < 60
  p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'beep', canalTexto });
  await espera(40); // tocando: timer deve estar parado
  assert.equal(vm.estaNaCall(), true);
  lib.jogador.stop();
  await p;
  await espera(40);
  assert.equal(vm.estaNaCall(), true, 'timer reiniciou do zero');
  await espera(60);
  assert.equal(vm.estaNaCall(), false);
  assert.equal(avisos.length, 1);
});

test('~sair manual: sai sem mandar o aviso de inatividade', async () => {
  const { vm, lib, guild, canalVoz, canalTexto, avisos } = montar();
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(5);
  lib.jogador.stop();
  await p;
  vm.sair();
  assert.equal(vm.estaNaCall(), false);
  await espera(120);
  assert.equal(avisos.length, 0);
});

test('sair durante a reprodução interrompe o som e libera o manager', async () => {
  const { vm, guild, canalVoz, canalTexto } = montar();
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(5);
  vm.sair();
  await p;
  assert.equal(vm.tocandoAgora, null);
  const p2 = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'beep', canalTexto });
  await espera(5);
  assert.equal(vm.tocandoAgora, 'beep');
  vm.sair();
  await p2;
});

test('expulso da call durante o som: o pedido termina e o estado é limpo', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(5);
  lib.conexoes[0].destroy();
  await p;
  assert.equal(vm.estaNaCall(), false);
  assert.equal(vm.tocandoAgora, null);
});

test('player travado: o limite de segurança encerra o pedido com erro', async () => {
  const { vm, guild, canalVoz, canalTexto } = montar({ limiteTocarMs: 40 });
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto }), /não consegui tocar/i);
  assert.equal(vm.tocandoAgora, null);
  vm.sair();
});

test('falha ao entrar na call: avisa, não fica ocupado nem com conexão pendurada', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  lib.falharEntrada = true;
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto }), /não consegui entrar na sua call/i);
  assert.equal(vm.estaNaCall(), false);
  lib.falharEntrada = false;
  const p = vm.tocar({ guild, canalVoz: canalVoz(), nome: 'honk', canalTexto });
  await espera(5);
  assert.equal(vm.tocandoAgora, 'honk');
  lib.jogador.stop();
  await p;
  vm.sair();
});

test('canal sem permissão, som inexistente e arquivo sumido', async () => {
  const { vm, lib, guild, canalVoz, canalTexto } = montar();
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz('v', { joinable: false }), nome: 'honk', canalTexto }), /Não consigo entrar/);
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz('v', { speakable: false }), nome: 'honk', canalTexto }), /permissão de falar/);
  await assert.rejects(vm.tocar({ guild, canalVoz: canalVoz(), nome: 'nao-existe', canalTexto }), /não encontrei o som/i);
  assert.equal(lib.conexoes.length, 0);
  assert.equal(vm.estaNaCall(), false);
});
