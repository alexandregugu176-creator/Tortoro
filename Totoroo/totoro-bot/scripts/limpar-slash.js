'use strict';

/**
 * Migração: remove os slash commands (/) cadastrados pela versão antiga, globais e do servidor.
 * Rode uma vez: npm run limpar-slash
 */
const { REST, Routes } = require('discord.js');
const { carregarEnv } = require('../src/config');

carregarEnv();

async function main() {
  const token = (process.env.DISCORD_TOKEN || '').trim();
  const guildId = (process.env.GUILD_ID || '').trim();
  if (!token) throw new Error('DISCORD_TOKEN não definido.');

  const rest = new REST({ version: '10' }).setToken(token);
  const app = await rest.get(Routes.currentApplication());

  const globais = await rest.get(Routes.applicationCommands(app.id));
  console.log(`Comandos globais encontrados: ${globais.length}${globais.length ? ' (' + globais.map((c) => '/' + c.name).join(', ') + ')' : ''}`);
  await rest.put(Routes.applicationCommands(app.id), { body: [] });

  if (guildId) {
    const locais = await rest.get(Routes.applicationGuildCommands(app.id, guildId));
    console.log(`Comandos do servidor encontrados: ${locais.length}${locais.length ? ' (' + locais.map((c) => '/' + c.name).join(', ') + ')' : ''}`);
    await rest.put(Routes.applicationGuildCommands(app.id, guildId), { body: [] });
  } else {
    console.log('GUILD_ID não definido: só os comandos globais foram limpos. Defina GUILD_ID para limpar também os do servidor.');
  }
  console.log('Pronto. Os slash commands antigos foram removidos.');
}

main().catch((e) => {
  console.error('Falhou:', e.message);
  process.exit(1);
});
