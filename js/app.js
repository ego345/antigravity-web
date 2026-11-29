// Antigravity Mini — Entry Point
import {
  state,
  APP_VERSION,
  initStore,
  subscribe,
  createSession,
  selectSession,
  persistStore,
  notify,
} from './store.js';
import { checkConnection } from './api.js';
import { renderChat, initComposer } from './chat.js';
import { initSettings, openSettings, applyTheme } from './settings.js';

function renderSidebar() {
  const list = document.getElementById('session-list');
  const dot = document.getElementById('conn-dot');
  const ver = document.getElementById('sidebar-version');
  if (dot) dot.dataset.state = state.connState;
  if (ver) ver.textContent = APP_VERSION;
  if (!list) return;

  list.innerHTML = '';
  for (const s of state.sessions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'session-item' + (s.id === state.activeSessionId ? ' active' : '');

    const title = document.createElement('span');
    title.className = 'session-item-title';
    title.textContent = s.title;

    const meta = document.createElement('span');
    meta.className = 'session-item-meta';
    const dt = new Date(s.updatedAt);
    meta.textContent = `${s.messages.length}件 · ${dt.getHours()}:${String(dt.getMinutes()).padStart(2, '0')}`;

    btn.append(title, meta);
    btn.addEventListener('click', () => {
      selectSession(s.id);
      closeDrawer();
    });
    list.appendChild(btn);
  }
}

function renderModePopover() {
  const list = document.getElementById('popover-preset-list');
  const pop = document.getElementById('mode-popover');
  if (!list) return;

  list.innerHTML = '';
  for (const p of state.presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'popover-item' + (p.id === state.activePresetId ? ' active' : '');

    const label = document.createElement('span');
    label.textContent = p.name;
    btn.appendChild(label);

    if (p.id === state.activePresetId) {
      const check = document.createElement('span');
      check.textContent = '✓';
      btn.appendChild(check);
    }

    btn.addEventListener('click', async () => {
      state.activePresetId = p.id;
      await persistStore();
      notify();
      if (pop && pop.hidePopover) pop.hidePopover();
    });
    list.appendChild(btn);
  }
}

function openDrawer() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('drawer-backdrop');
  const toggle = document.getElementById('btn-toggle-sidebar');
  if (sb) sb.classList.add('open');
  if (bd) bd.hidden = false;
  if (toggle) toggle.setAttribute('aria-expanded', 'true');
}

function closeDrawer() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('drawer-backdrop');
  const toggle = document.getElementById('btn-toggle-sidebar');
  if (sb) sb.classList.remove('open');
  if (bd) bd.hidden = true;
  if (toggle) toggle.setAttribute('aria-expanded', 'false');
}

function bindEvents() {
  document.getElementById('btn-new-chat')?.addEventListener('click', () => {
    createSession('新しい会話');
    closeDrawer();
    document.getElementById('composer-input')?.focus();
  });

  document.getElementById('btn-toggle-sidebar')?.addEventListener('click', () => {
    const sb = document.getElementById('sidebar');
    if (sb?.classList.contains('open')) closeDrawer();
    else openDrawer();
  });

  document.getElementById('drawer-backdrop')?.addEventListener('click', closeDrawer);

  document.getElementById('btn-open-settings')?.addEventListener('click', () => {
    closeDrawer();
    openSettings('connection');
  });

  document.getElementById('btn-popover-settings')?.addEventListener('click', () => {
    const pop = document.getElementById('mode-popover');
    if (pop && pop.hidePopover) pop.hidePopover();
    openSettings('rules');
  });

  // External keyboard shortcuts for iPad mini (Cmd+, for Settings, Cmd+N for New Chat)
  document.addEventListener('keydown', (e) => {
    if (e.metaKey && e.key === ',') {
      e.preventDefault();
      openSettings('connection');
    } else if (e.metaKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      createSession('新しい会話');
    }
  });
}

async function registerSW() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch {
      // ignore on non-HTTPS local preview if unsupported
    }
  }
}

async function boot() {
  subscribe(() => {
    renderSidebar();
    renderChat();
    renderModePopover();
  });

  initComposer();
  initSettings();
  bindEvents();

  await initStore();
  applyTheme();
  await registerSW();
  if (state.serverUrl) {
    checkConnection();
  }
}

boot();
