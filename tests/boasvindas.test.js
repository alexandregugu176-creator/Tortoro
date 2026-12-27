'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CANAL_BOAS_VINDAS_ID,
  CANAL_DESPEDIDA_ID,
  CANAL_APRESENTACAO_ID,
  CANAL_CHAT_ID,
  darBoasVindas,
  darDespedida,
} = require('../src/boasvindas');
const { silencioso } = require('./helpers');

function montarCliente(canal = null) {
  const enviadas = [];
  const canaisBuscados = [];
  const canalPadrao = {
    isTextBased: () => true,
    send: async (o) => enviadas.push(o),
  };
  const client = {
    channels: {
      fetch: async (id) => {
        canaisBuscados.push(id);
        return canal ?? canalPadrao;
      },
    },
  };
  return { client, enviadas, canaisBuscados };
}

test('darBoasVindas envia no canal 1165487224855474247 marcando novo usuário e citando os canais', async () => {
  const { client, enviadas, canaisBuscados } = montarCliente();
  const ok = await darBoasVindas(
    { id: '777777777777777777', user: { id: '777777777777777777', bot: false }, guild: { id: '900' } },
    { client, config: { guildId: null }, log: silencioso },
  );

  assert.equal(ok, true);
  assert.deepEqual(canaisBuscados, [CANAL_BOAS_VINDAS_ID]);
  assert.equal(CANAL_BOAS_VINDAS_ID, '1165487224855474247');
  assert.equal(enviadas.length, 1);

  const msg = enviadas[0];
  assert.match(msg.content, /<@777777777777777777>/);
  assert.match(msg.content, new RegExp(`<#${CANAL_APRESENTACAO_ID}>`));
  assert.match(msg.content, new RegExp(`<#${CANAL_CHAT_ID}>`));
  assert.equal(CANAL_APRESENTACAO_ID, '1211688022299508736');
  assert.equal(CANAL_CHAT_ID, '1471563541181108344');
  assert.deepEqual(msg.allowedMentions, { parse: [], users: ['777777777777777777'] });
});

test('darDespedida envia no canal 1165487226298318900 por padrão', async () => {
  const { client, enviadas, canaisBuscados } = montarCliente();
  const ok = await darDespedida(
    { id: '777', displayName: 'Fulano', user: { id: '777', bot: false, username: 'fulano' } },
    { client, config: { guildId: null }, log: silencioso },
  );

  assert.equal(ok, true);
  assert.equal(CANAL_DESPEDIDA_ID, '1165487226298318900');
  assert.deepEqual(canaisBuscados, [CANAL_DESPEDIDA_ID]);
  assert.equal(enviadas.length, 1);
});

test('darDespedida usa o canal de boas-vindas como fallback se o canal próprio falhar', async () => {
  const enviadas = [];
  const canaisBuscados = [];
  const canalBoasVindas = {
    isTextBased: () => true,
    send: async (o) => enviadas.push(o),
  };
  const client = {
    channels: {
      fetch: async (id) => {
        canaisBuscados.push(id);
        if (id === CANAL_DESPEDIDA_ID) throw new Error('Missing Access');
        return canalBoasVindas;
      },
    },
  };
  const ok = await darDespedida(
    { id: '777', displayName: 'Fulano', user: { id: '777', bot: false, username: 'fulano' } },
    { client, config: { guildId: null }, log: silencioso },
  );

  assert.equal(ok, true);
  assert.deepEqual(canaisBuscados, [CANAL_DESPEDIDA_ID, CANAL_BOAS_VINDAS_ID]);
  assert.equal(enviadas.length, 1);
});

test('darBoasVindas ignora bots e outro servidor quando GUILD_ID está configurado', async () => {
  const { client, enviadas } = montarCliente();
  assert.equal(
    await darBoasVindas({ id: '888', user: { id: '888', bot: true }, guild: { id: '900' } }, { client, config: {}, log: silencioso }),
    false,
  );
  assert.equal(
    await darBoasVindas({ id: '888', user: { id: '888', bot: false }, guild: { id: '999' } }, { client, config: { guildId: '900' }, log: silencioso }),
    false,
  );
  assert.equal(enviadas.length, 0);
});
