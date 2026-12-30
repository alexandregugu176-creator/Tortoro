'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Executa o frontend real com uma superfície DOM mínima, sem instalar um navegador.
test('Frontend da dashboard faz login, renderiza conteúdo como texto e encerra a sessão', async () => {
  class Element {
    constructor() { this.hidden = false; this.value = ''; this.textContent = ''; this.children = []; this.listeners = {}; }
    addEventListener(event, handler) { this.listeners[event] = handler; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    set innerHTML(_) { assert.fail('Conteúdo dinâmico deve usar textContent.'); }
  }
  const html = fs.readFileSync(path.join(__dirname, '../src/admin/public/index.html'), 'utf8');
  const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map((match) => [match[1], new Element()]));
  for (const match of html.matchAll(/id="([^"]+)"[^>]*\bhidden\b/g)) elements.get(match[1]).hidden = true;
  const status = {
    online: true, ping: 20, memoryMB: 50, uptimeMs: 120000, maintenance: false,
    botTag: 'Totoro', guild: { name: '<img src=x onerror=alert(1)>' },
    sounds: { count: 1, max: 20 }, voice: { channelName: null },
  };
  const requests = [];
  let authenticated = false;
  const intervals = [];
  const context = vm.createContext({
    document: { getElementById: (id) => {
      assert.ok(elements.has(id), `Elemento ${id} deve existir no HTML`);
      return elements.get(id);
    }, createElement: () => new Element(), hidden: false },
    setInterval: (handler) => intervals.push(handler),
    fetch: async (url, options) => {
      requests.push({ url, options });
      assert.equal(options.credentials, 'same-origin');
      let data;
      if (url === '/api/auth/me') data = { authenticated };
      else if (url === '/api/auth/login') {
        assert.equal(JSON.parse(options.body).password, 'senha-teste');
        authenticated = true;
        data = { ok: true };
      } else if (url === '/api/auth/logout') { authenticated = false; data = { ok: true }; }
      else {
        assert.equal(authenticated, true, 'Dados privados exigem login');
        if (url === '/api/bot/status') data = status;
        else if (url.startsWith('/api/bot/logs')) data = { logs: [{ level: 'info', message: '<script>alert(1)</script>' }] };
        else if (url === '/api/bot/discord/channels') data = { text: [{ id: '123', name: 'geral' }] };
        else if (url === '/api/bot/discord/messages') data = { ok: true };
        else if (url === '/api/bot/bot/maintenance') { status.maintenance = JSON.parse(options.body).enabled; data = { ok: true }; }
        else assert.fail(`Endpoint inesperado: ${url}`);
      }
      return { ok: true, status: 200, json: async () => data };
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/admin/public/dashboard.js'), 'utf8'), context);
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  await flush();
  assert.equal(elements.get('login').hidden, false);
  assert.equal(elements.get('dashboard').hidden, true);
  assert.equal(requests.length, 1);

  elements.get('password').value = 'senha-teste';
  elements.get('login-form').listeners.submit({ preventDefault() {}, submitter: new Element() });
  await flush();
  assert.equal(elements.get('password').value, '');
  assert.equal(elements.get('dashboard').hidden, false);
  assert.equal(elements.get('metrics').children.length, 4);
  assert.equal(elements.get('logs').textContent, '[info] <script>alert(1)</script>');
  assert.ok(elements.get('details').children.some((element) => element.textContent === status.guild.name));

  elements.get('channel').value = '123';
  elements.get('message').value = 'Olá';
  elements.get('message-form').listeners.submit({ preventDefault() {}, submitter: new Element() });
  await flush();
  const message = requests.find((request) => request.url === '/api/bot/discord/messages');
  assert.deepEqual(JSON.parse(message.options.body), { channelId: '123', content: 'Olá' });
  assert.equal(elements.get('message').value, '');
  await elements.get('maintenance').listeners.click({ currentTarget: new Element() });
  assert.equal(status.maintenance, true);

  await elements.get('logout').listeners.click({ currentTarget: new Element() });
  assert.equal(elements.get('dashboard').hidden, true);
  assert.equal(elements.get('logs').textContent, '');
  assert.equal(elements.get('metrics').children.length, 0);
  const count = requests.length;
  await intervals[0]();
  assert.equal(requests.length, count, 'Atualização automática deve parar sem sessão');
});
