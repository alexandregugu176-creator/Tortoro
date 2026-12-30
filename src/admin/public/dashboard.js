'use strict';

const $ = (id) => document.getElementById(id);
let maintenance = false;
let refreshing = false;
let sessionVersion = 0;

function showSession(authenticated) {
  sessionVersion += 1;
  $('login').hidden = authenticated;
  $('dashboard').hidden = !authenticated;
  $('logout').hidden = !authenticated;
  if (!authenticated) {
    $('metrics').replaceChildren();
    $('details').replaceChildren();
    $('logs').textContent = '';
    $('channel').replaceChildren();
    $('message').value = '';
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && url !== '/api/auth/login') showSession(false);
    throw new Error(data.error || 'Não foi possível concluir a solicitação.');
  }
  return data;
}

function renderStatus(status) {
  maintenance = status.maintenance;
  $('metrics').replaceChildren();
  for (const [label, value] of [
    ['Conexão', status.online ? 'Online' : 'Offline'],
    ['Latência', status.ping === null ? '—' : `${status.ping} ms`],
    ['Memória', `${status.memoryMB} MB`],
    ['Soundboard', `${status.sounds.count} / ${status.sounds.max}`],
  ]) {
    const card = document.createElement('div');
    card.className = 'metric';
    const title = document.createElement('span');
    title.textContent = label;
    const content = document.createElement('strong');
    content.textContent = value;
    card.append(title, content);
    $('metrics').append(card);
  }
  $('details').replaceChildren();
  for (const [label, value] of [
    ['Bot', status.botTag || 'Conectando…'],
    ['Servidor', status.guild?.name || 'Indisponível'],
    ['Tempo ativo', `${Math.floor(status.uptimeMs / 60000)} min`],
    ['Voz', status.voice.channelName || 'Desconectado'],
    ['Manutenção', maintenance ? 'Ativada' : 'Desativada'],
  ]) {
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    $('details').append(term, description);
  }
  $('maintenance').textContent = maintenance ? 'Desativar manutenção' : 'Ativar manutenção';
}

async function refresh() {
  if (refreshing || $('dashboard').hidden) return;
  refreshing = true;
  const version = sessionVersion;
  try {
    const [status, logs, channels] = await Promise.all([
      api('/api/bot/status'), api('/api/bot/logs?limit=100'), api('/api/bot/discord/channels'),
    ]);
    if (version !== sessionVersion) return;
    renderStatus(status);
    $('logs').textContent = logs.logs.map((entry) => `[${entry.level}] ${entry.message}`).join('\n') || 'Nenhum log disponível.';
    const selected = $('channel').value;
    $('channel').replaceChildren();
    for (const channel of channels.text) {
      const option = document.createElement('option');
      option.value = channel.id;
      option.textContent = `#${channel.name}`;
      $('channel').append(option);
    }
    if (channels.text.some((channel) => channel.id === selected)) $('channel').value = selected;
    $('notice').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}.`;
  } catch (error) {
    $('notice').textContent = error.message;
  } finally {
    refreshing = false;
  }
}

async function action(button, task) {
  button.disabled = true;
  try { await task(); } catch (error) { $('notice').textContent = error.message; }
  finally { button.disabled = false; }
}

$('login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  action(event.submitter, async () => {
    await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: $('password').value }) });
    $('password').value = '';
    showSession(true);
    await refresh();
  });
});
$('logout').addEventListener('click', (event) => action(event.currentTarget, async () => {
  await api('/api/auth/logout', { method: 'POST' });
  showSession(false);
  $('notice').textContent = 'Você saiu do painel.';
}));
$('refresh').addEventListener('click', refresh);
$('maintenance').addEventListener('click', (event) => action(event.currentTarget, async () => {
  await api('/api/bot/bot/maintenance', { method: 'POST', body: JSON.stringify({ enabled: !maintenance }) });
  await refresh();
}));
$('message-form').addEventListener('submit', (event) => {
  event.preventDefault();
  action(event.submitter, async () => {
    await api('/api/bot/discord/messages', { method: 'POST', body: JSON.stringify({ channelId: $('channel').value, content: $('message').value }) });
    $('message').value = '';
    $('notice').textContent = 'Mensagem enviada ao Discord.';
  });
});

(async () => {
  try {
    const session = await api('/api/auth/me');
    showSession(session.authenticated);
    await refresh();
  } catch (error) {
    showSession(false);
    $('notice').textContent = error.message;
  }
})();
setInterval(() => { if (!document.hidden) refresh(); }, 10000);
