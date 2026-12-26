const resolvers = {
  cloudflare: { name: 'Cloudflare', url: 'https://cloudflare-dns.com/dns-query' },
  google: { name: 'Google', url: 'https://dns.google/resolve' }
};
const DNS_TYPES = Object.freeze({ A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33 });
const typeNames = Object.fromEntries(Object.entries(DNS_TYPES).map(([name, code]) => [code, name]));
const statusNames = { 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED' };
const historyStorage = window.pageStorage;
const MAX_HISTORY = 20;
const DNSBL_ZONE = 'bl.spamcop.net';
const DNSBL_TEST_IP = '127.0.0.2';
const dnsCache = new Map();

const byId = id => document.getElementById(id);
const form = byId('lookupForm');
const domainInput = byId('domainInput');
const typeSelect = byId('typeSelect');
const resolverSelect = byId('resolverSelect');
const submitButton = byId('submitButton');
const resultBody = byId('resultBody');
const emptyResult = resultBody.firstElementChild;
const exportButton = byId('exportButton');
const modeButtons = document.querySelectorAll('[data-mode]');
const dateFormat = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('sv-SE');

let mode = 'dns';
let history = readHistory();
let requestId = 0;
let lastResult = null;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function normalizeDomain(input) {
  try {
    const isUrl = /^https?:\/\//i.test(input);
    if (!isUrl && /[\s/@:\\?#%]/u.test(input)) return null;

    const name = new URL(isUrl ? input : 'http://' + input).hostname.replace(/\.$/, '');
    const labels = name.split('.');
    if (name.length > 253 || labels.length < 2 || /^\d+$/.test(labels.at(-1))) return null;

    return labels.every(label => /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label)) ? name : null;
  } catch {
    return null;
  }
}

function ipv4Parts(input) {
  const parts = input.split('.');
  if (parts.length !== 4 || !parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return null;
  return parts.map(Number);
}

function formatIpForPtr(input) {
  const ipv4 = ipv4Parts(input);
  if (ipv4) return ipv4.reverse().join('.') + '.in-addr.arpa';
  if (!input.includes(':') || !/^[\da-f:.]+$/i.test(input)) return null;

  try {
    const normalized = new URL('http://[' + input + ']/').hostname.slice(1, -1);
    const [left, right] = normalized.split('::');
    const prefix = left ? left.split(':') : [];
    const suffix = right ? right.split(':') : [];
    const zeroes = Array(8 - prefix.length - suffix.length).fill('0');
    const expanded = [...prefix, ...zeroes, ...suffix].map(part => part.padStart(4, '0')).join('');

    return Array.from(expanded).reverse().join('.') + '.ip6.arpa';
  } catch {
    return null;
  }
}

async function fetchJson(url, accept) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      headers: { Accept: accept },
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store'
    });
    if (!response.ok) throw new Error(`Tjänsten svarade med HTTP ${response.status}.`);
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Tjänsten svarade inte inom 8 sekunder.');
    if (error instanceof SyntaxError) throw new Error('Tjänsten skickade ett ogiltigt svar.');
    if (error instanceof TypeError) throw new Error('Kunde inte nå tjänsten. Kontrollera anslutningen och försök igen.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchDns(resolver, name, type) {
  const url = new URL(resolver.url);
  url.searchParams.set('name', name);
  url.searchParams.set('type', type);
  const data = await fetchJson(url, 'application/dns-json');
  const answers = data?.Answer ?? [];
  if (!Number.isInteger(data?.Status) || !Array.isArray(answers) || answers.some(record =>
    typeof record?.name !== 'string' || typeof record.data !== 'string' ||
    !Number.isInteger(record.type) || !Number.isInteger(record.TTL) || record.TTL < 0
  )) throw new Error('Resolverns DNS-svar gick inte att läsa.');

  return {
    status: data.Status,
    truncated: data.TC === true,
    authenticated: data.AD === true,
    answers: answers.map(record => ({ name: record.name, type: record.type, ttl: record.TTL, data: record.data }))
  };
}

function clearCache() {
  dnsCache.clear();
}

async function lookupDns(query) {
  const key = `${query.resolverKey}:${query.type}:${query.name}`;
  const cached = dnsCache.get(key);
  const now = performance.now();

  if (cached && now < cached.expires) {
    const age = Math.floor((now - cached.time) / 1000);
    return {
      reply: { ...cached.reply, answers: cached.reply.answers.map(record => ({ ...record, ttl: record.ttl - age })) },
      cached: true,
      duration: null
    };
  }
  dnsCache.delete(key);
  const reply = await fetchDns(query.resolver, query.name, query.type);
  const time = performance.now();
  const duration = Math.round(time - now);

  if (reply.truncated) throw new Error('Resolvern skickade ett avkortat DNS-svar. Prova en annan resolver.');
  if (reply.status !== 0 && reply.status !== 3) {
    throw new Error(`DNS-frågan misslyckades (${statusNames[reply.status] ?? `kod ${reply.status}`}). Prova en annan resolver eller försök igen.`);
  }

  const ttl = Math.min(300, ...reply.answers.map(record => record.ttl));
  if (reply.status === 0 && reply.answers.length && ttl > 0) {
    if (dnsCache.size >= 100) dnsCache.delete(dnsCache.keys().next().value);
    dnsCache.set(key, { reply, time, expires: time + ttl * 1000 });
  }
  return { reply, cached: false, duration };
}

async function lookupBlocklist(query) {
  const name = ip => ipv4Parts(ip).reverse().join('.') + '.' + DNSBL_ZONE;
  const start = performance.now();
  const test = fetchDns(query.resolver, name(DNSBL_TEST_IP), 'A');
  const requested = query.name === DNSBL_TEST_IP ? test : fetchDns(query.resolver, name(query.name), 'A');
  const [testReply, reply] = await Promise.all([test, requested]);
  const isPositive = answer => !answer.truncated && answer.status === 0 &&
    answer.answers.some(record => record.type === DNS_TYPES.A && record.data === DNSBL_TEST_IP);

  // A resolver that cannot see the known test entry cannot confirm a negative result.
  if (!isPositive(testReply)) {
    throw new Error('Resolvern kunde inte bekräfta SpamCops testpost. Prova en annan resolver.');
  }
  if (!isPositive(reply) && (reply.truncated || reply.status !== 3 || reply.answers.length)) {
    throw new Error('SpamCop gav inget entydigt svar. Prova en annan resolver eller försök igen.');
  }

  return { listed: isPositive(reply), duration: Math.round(performance.now() - start) };
}

function readHistory() {
  try {
    const saved = JSON.parse(historyStorage?.read() ?? '[]');
    return Array.isArray(saved) ? saved.filter(item => item &&
      typeof item.domain === 'string' && Object.hasOwn(DNS_TYPES, item.type) &&
      typeof item.timestamp === 'string' && Number.isFinite(Date.parse(item.timestamp))
    ).slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function renderHistory() {
  const list = byId('historyList');
  list.replaceChildren();
  list.hidden = !history.length;
  byId('historyEmpty').hidden = Boolean(history.length);
  byId('clearHistory').hidden = !history.length;

  for (const item of history) {
    const row = element('li');
    const button = element('button');
    button.type = 'button';
    const body = element('span', undefined, 'history-content');
    body.append(
      element('strong', item.domain),
      element('small', `${item.type} · ${item.resolverName ?? 'Cloudflare'} · ${dateFormat.format(new Date(item.timestamp))}`)
    );
    const arrow = element('span', '↗', 'history-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    button.append(body, arrow);
    button.addEventListener('click', () => {
      setMode('dns');
      const key = Object.keys(resolvers).find(key => resolvers[key].name === item.resolverName);
      domainInput.value = item.domain;
      typeSelect.value = item.type;
      updateInput();
      domainInput.focus({ preventScroll: true });
      form.scrollIntoView({ block: 'nearest' });
      if (!key) {
        byId('inputHelp').textContent = 'Välj en av de tillgängliga resolvrarna för att göra om uppslaget.';
        resolverSelect.focus();
        return;
      }
      resolverSelect.value = key;
      form.requestSubmit();
    });
    row.append(button);
    list.append(row);
  }
}

function saveLookup(query, remember) {
  // Never save credentials, paths or query strings from a pasted URL.
  const domain = query.type === 'PTR' ? query.input : query.name;
  const entry = { domain, type: query.type, resolverName: query.resolver.name, timestamp: new Date().toISOString() };
  if (!remember || !historyStorage?.allowed) entry.temporary = true;
  const older = history.filter(item =>
    item.domain !== entry.domain || item.type !== entry.type || item.resolverName !== entry.resolverName
  );
  history = [entry, ...older].slice(0, MAX_HISTORY);
  if (!entry.temporary) {
    historyStorage.write(JSON.stringify(history.filter(item => !item.temporary)));
  }
  renderHistory();
}

function resetInputError() {
  domainInput.removeAttribute('aria-invalid');
  byId('inputError').hidden = true;
  byId('inputError').textContent = '';
}

function updateInput() {
  const reverse = mode === 'dns' && typeSelect.value === 'PTR';
  const ipInput = mode === 'dnsbl' || reverse;
  byId('domainLabel').textContent = ipInput ? (reverse ? 'IP-adress' : 'IPv4-adress') : 'Domännamn';
  domainInput.placeholder = ipInput ? '8.8.8.8' : 'example.com';
  byId('inputHelp').textContent = mode === 'dnsbl'
    ? 'Kontrollera om en IPv4-adress är listad hos SpamCop.'
    : reverse ? 'Ange en IPv4- eller IPv6-adress för omvänd DNS.' : 'Du kan också klistra in en webbadress.';
  resetInputError();
}

function setBusy(busy) {
  submitButton.disabled = busy;
  byId('submitLabel').textContent = busy ? 'Söker …' : mode === 'dns' ? 'Slå upp' : 'Kontrollera';
}

function showEmpty() {
  lastResult = null;
  exportButton.hidden = true;
  resultBody.replaceChildren(emptyResult);
  byId('announcement').textContent = '';
}

function setMode(nextMode) {
  if (nextMode === mode) return;

  mode = nextMode;
  requestId++;
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  byId('typeField').hidden = mode !== 'dns';
  byId('dnsExamples').hidden = mode !== 'dns';
  byId('dnsblExamples').hidden = mode !== 'dnsbl';
  updateInput();
  setBusy(false);
  showEmpty();
}

function resultMeta(query, result) {
  const meta = element('div', undefined, 'result-meta');
  meta.append(element('strong', query.input), element('span', query.type, 'badge'));
  meta.append(element('span', query.resolver.name));
  if (result.cached) meta.append(element('span', '· Från cache'));
  else if (Number.isFinite(result.duration)) meta.append(element('span', `· ${numberFormat.format(result.duration)} ms`));
  return meta;
}

function renderResult(result, message, tone, records) {
  const meta = resultMeta(result.query, result);
  resultBody.replaceChildren(meta);
  if (result.reply?.authenticated) meta.append(element('span', 'DNSSEC-validerat', 'badge'));
  if (message) resultBody.append(element('p', message, `notice ${tone}`));
  if (records?.length) resultBody.append(renderRecords(records));
  byId('announcement').textContent = message || `${records.length} DNS-poster hittades.`;
}

function renderRecords(records) {
  const table = element('table', undefined, 'result-table');
  const header = table.createTHead().insertRow();
  for (const title of ['Typ', 'Värde och namn', 'TTL']) {
    const cell = element('th', title);
    cell.scope = 'col';
    header.append(cell);
  }

  const body = table.createTBody();
  for (const record of records) {
    const row = body.insertRow();
    row.insertCell().append(element('span', typeNames[record.type] ?? `TYPE${record.type}`, 'badge'));
    const value = row.insertCell();
    value.append(element('code', record.data), element('span', record.name, 'record-owner'));
    const ttl = row.insertCell();
    ttl.className = 'ttl';
    ttl.textContent = `${numberFormat.format(record.ttl)} s`;

    if (record.type === DNS_TYPES.A || record.type === DNS_TYPES.AAAA) addGeoLookup(value, record.data);
  }
  return table;
}

function addGeoLookup(cell, ip) {
  const url = new URL(encodeURIComponent(ip), 'https://ip.guide/');
  const button = element('button', 'Visa IP-info', 'text-button geo-button');
  const detail = element('span', '', 'geo-detail');
  button.type = 'button';
  detail.setAttribute('role', 'status');
  button.addEventListener('click', async () => {
    button.disabled = true;
    detail.textContent = 'Hämtar IP-info …';
    try {
      const data = await fetchJson(url, 'application/json');
      const location = [data.location?.city, data.location?.country].filter(Boolean).join(', ');
      const network = data.network?.autonomous_system?.organization;
      detail.textContent = [location, network].filter(Boolean).join(' · ') || 'IP Guide saknar plats- och nätinformation.';
      button.textContent = 'IP-info hämtad';
    } catch {
      detail.textContent = 'IP Guide kunde inte svara. Försök igen.';
      button.disabled = false;
    }
  });
  cell.append(button, detail);
}

function describeDnsResult(query, reply) {
  if (reply.status === 3) {
    return reply.answers.length
      ? 'Aliasets målnamn finns inte (NXDOMAIN).'
      : 'Namnet finns inte enligt resolvern (NXDOMAIN).';
  }
  if (!reply.answers.some(record => record.type === DNS_TYPES[query.type])) {
    return `Resolvern svarade, men hittade inga ${query.type}-poster för namnet.`;
  }
  return '';
}

function readQuery() {
  const input = domainInput.value.trim();
  const type = mode === 'dns' ? typeSelect.value : 'DNSBL';
  const resolverKey = resolverSelect.value;
  let name;
  let error;
  if (type === 'PTR') {
    name = formatIpForPtr(input);
    error = 'Ange en giltig IPv4- eller IPv6-adress, till exempel 8.8.8.8.';
  } else if (type === 'DNSBL') {
    name = ipv4Parts(input)?.join('.');
    error = 'Ange en giltig IPv4-adress, till exempel 8.8.8.8.';
  } else {
    name = normalizeDomain(input);
    error = 'Ange ett giltigt domännamn, till exempel example.com.';
  }

  if (name) return { input, name, type, resolverKey, resolver: resolvers[resolverKey] };

  const inputError = byId('inputError');
  domainInput.setAttribute('aria-invalid', 'true');
  inputError.hidden = false;
  inputError.textContent = error;
  domainInput.focus();
  return null;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  resetInputError();
  const query = readQuery();
  if (!query) return;

  const id = ++requestId;
  const remember = historyStorage?.allowed;
  lastResult = null;
  exportButton.hidden = true;
  setBusy(true);
  renderResult({ query }, 'Väntar på svar …', '');

  try {
    if (query.type === 'DNSBL') {
      const result = await lookupBlocklist(query);
      if (id !== requestId) return;

      const message = query.name === DNSBL_TEST_IP
        ? 'SpamCops testadress är listad. Kontrollen fungerar.'
        : result.listed ? 'IP-adressen är listad hos SpamCop.' : 'IP-adressen är inte listad hos SpamCop.';
      renderResult({ query, ...result }, message, '');
    } else {
      const result = await lookupDns(query);
      if (id !== requestId) return;

      const message = describeDnsResult(query, result.reply);
      lastResult = { ...result, query, message };
      renderResult(lastResult, message, '', result.reply.answers);
      exportButton.hidden = false;
      saveLookup(query, remember);
    }
  } catch (error) {
    if (id === requestId) renderResult({ query }, error.message, 'error');
  } finally {
    if (id === requestId) setBusy(false);
  }
});

exportButton.addEventListener('click', () => {
  if (!lastResult) return;
  const { query, reply, message, cached, duration } = lastResult;
  const rows = [
    `DNS-uppslag – ${query.input}`,
    `Posttyp: ${query.type}`,
    `Resolver: ${query.resolver.name}`,
    cached ? 'Från cache' : `Svarstid: ${duration} ms`,
    ...(reply.authenticated ? ['DNSSEC-validerat'] : []),
    '',
    ...(message ? [message] : []),
    ...reply.answers.map(record => `${record.name}\t${record.ttl}\tIN\t${typeNames[record.type] ?? `TYPE${record.type}`}\t${record.data}`)
  ];
  const url = URL.createObjectURL(new Blob([rows.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }));
  const link = element('a');
  link.href = url;
  link.download = `dns-${query.name}-${query.type}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

for (const button of modeButtons) button.addEventListener('click', () => setMode(button.dataset.mode));
for (const button of document.querySelectorAll('[data-query]')) {
  button.addEventListener('click', () => {
    domainInput.value = button.dataset.query;
    if (button.dataset.type) typeSelect.value = button.dataset.type;
    updateInput();
    form.requestSubmit();
  });
}

domainInput.addEventListener('input', resetInputError);
typeSelect.addEventListener('change', updateInput);
byId('clearHistory').addEventListener('click', () => {
  if (confirm('Vill du rensa din lokala sökhistorik?')) {
    history = [];
    historyStorage?.clear();
    renderHistory();
    domainInput.focus({ preventScroll: true });
  }
});
if (historyStorage) {
  byId('storageLink').hidden = false;
  window.addEventListener('storagechoice', ({ detail }) => {
    if (detail.previous === true && !detail.choice) history = [];
    if (detail.choice && !detail.userAction) history = readHistory();
    renderHistory();
  });
  window.addEventListener('storage', event => {
    if (event.key === 'dnsQueryHistory' && historyStorage.allowed) {
      history = readHistory();
      renderHistory();
    }
  });
}
renderHistory();
updateInput();
