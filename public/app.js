'use strict';

// Log text is untrusted. Everything reaches the page through textContent; innerHTML is never used.
const $ = (id) => document.getElementById(id);
const PRIORITIES = [['act', 'Act now'], ['pending', 'Pending'], ['fyi', 'For information']];
const STATES = {
  new_tonight: 'New tonight',
  still_open: 'Still open',
  newly_resolved: 'Resolved overnight',
  resolved_earlier: 'Resolved earlier',
};
const SLOW_SECONDS = 40;
const TIMEOUT_MS = 120000; // longer than the server allows for a model call and its one retry

let feed = null;
let ticker = null;
let current = null; // AbortController of the newest request; older replies are ignored

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  node.append(...children);
  return node;
}

async function requestJson(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (error.name === 'TimeoutError') throw new Error('The request took too long.');
    throw new Error('The server could not be reached.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body && body.message ? [].concat(body.message).join('; ') : 'No details given.';
    throw new Error(`${detail} (HTTP ${response.status})`);
  }
  if (!body) throw new Error('The server sent an unreadable reply.');
  return body;
}

/** One request returns everything, so this shows what is known: what was sent, what runs now, and for how long. */
function showProgress(morningDate) {
  const startedAt = Date.now();
  const tick = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    $('elapsed').textContent = `${seconds} s`;
    $('slow').hidden = seconds < SLOW_SECONDS;
  };
  hideProgress();
  $('step-log').textContent = `Hotel log loaded: ${feed.events.length} events and the written night logs.`;
  $('step-ai').firstElementChild.textContent = `The AI is reading every entry up to 07:00 on ${morningDate} and picking out the facts.`;
  tick();
  ticker = setInterval(tick, 1000);
  $('progress').hidden = false;
}

function hideProgress() {
  clearInterval(ticker);
  $('progress').hidden = true;
}

async function load() {
  if (current) current.abort();
  const controller = new AbortController();
  current = controller;
  // An old handover must not stay on screen under a new date.
  $('handover').replaceChildren();
  $('error').hidden = true;
  $('handover').setAttribute('aria-busy', 'true');
  try {
    if (!feed) {
      $('status').textContent = 'Loading the hotel log…';
      const loaded = await requestJson('handover/sample', { signal: controller.signal });
      if (current !== controller) return;
      feed = loaded;
      $('hotel').textContent = feed.hotel.name;
      $('morning').value = feed.mornings[feed.mornings.length - 1];
      $('morning').disabled = false;
      $('controls').querySelector('button').disabled = false;
    }
    const morningDate = $('morning').value;
    $('status').textContent = `Preparing the handover for ${morningDate}. This usually takes under a minute.`;
    showProgress(morningDate);
    const handover = await requestJson('handover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotel: feed.hotel, events: feed.events, proseText: feed.proseText, morningDate }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    if (current !== controller) return;
    render(handover);
  } catch (error) {
    if (current !== controller || error.name === 'AbortError') return;
    $('status').textContent = '';
    $('error-text').textContent = `No handover to show. ${error.message}`;
    $('error').hidden = false;
  } finally {
    if (current === controller) {
      hideProgress();
      $('handover').removeAttribute('aria-busy');
    }
  }
}

function render(handover) {
  const count = (priority) => handover.items.filter((i) => i.priority === priority).length;
  $('status').textContent =
    `${handover.morningDate}: ${count('act')} to act on, ${count('pending')} pending, ${count('fyi')} for information.`;

  const sections = [];
  if (handover.warnings.length > 0) {
    const list = el('ul', {}, handover.warnings.map((text) => el('li', { text })));
    sections.push(el('div', { className: 'notice' }, [el('h3', { text: 'Check the log' }), list]));
  }
  for (const [priority, label] of PRIORITIES) {
    const items = handover.items.filter((i) => i.priority === priority);
    if (items.length === 0) continue;
    const children = [el('h2', { text: `${label} (${items.length})` }), ...items.map((i) => renderItem(i, handover.sources))];
    sections.push(el('section', { className: priority }, children));
  }
  const { routineEarlier, nonOperational } = handover.coverage;
  const hidden = [...routineEarlier, ...nonOperational];
  if (hidden.length > 0) {
    const summary = `Not listed above: ${hidden.length} routine entries from earlier nights or greetings`;
    sections.push(renderSources(summary, hidden.map((ref) => ({ ref })), handover.sources));
  }
  $('handover').replaceChildren(...sections);
}

function renderItem(item, sources) {
  const since = item.since ? ` since the night ending ${item.since}` : '';
  const children = [
    el('div', { className: 'top' }, [
      el('h3', { text: item.title }),
      el('span', { className: 'state', text: `${STATES[item.state]}${item.state === 'still_open' ? since : ''}` }),
    ]),
    el('p', { className: 'statement', text: item.statement }),
  ];
  if (item.flags.length > 0) {
    children.push(el('ul', { className: 'flags' }, item.flags.map((f) => el('li', { text: f.message }))));
  }
  children.push(renderSources(`Source (${item.refs.join(', ')})`, item.timeline, sources));
  return el('article', {}, children);
}

function renderSources(summary, entries, sources) {
  const shown = new Set();
  const blocks = [];
  for (const { ref, quote } of entries) {
    const source = sources[ref];
    if (!source || shown.has(ref)) continue;
    shown.add(ref);
    const facts = [source.logged, source.type, source.room && `room ${source.room}`, source.guest, source.status];
    const meta = `${ref} · ${facts.filter(Boolean).join(' · ')}`;
    blocks.push(el('div', { className: 'source' }, [el('p', { text: meta }), highlighted(source.text, quote)]));
  }
  return el('details', {}, [el('summary', { text: summary }), ...blocks]);
}

/** Original text with the quoted part marked, built from text nodes only. */
function highlighted(text, quote) {
  const at = quote && quote !== text ? text.indexOf(quote) : -1;
  if (at < 0) return el('pre', { text: text || '(no description)' });
  const parts = [text.slice(0, at), el('mark', { text: quote }), text.slice(at + quote.length)];
  return el('pre', {}, parts);
}

$('controls').addEventListener('submit', (event) => {
  event.preventDefault();
  void load();
});
$('morning').addEventListener('change', () => {
  if ($('morning').value) void load();
});
$('retry').addEventListener('click', () => void load());
void load();
