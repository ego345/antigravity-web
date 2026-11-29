// Antigravity Mini — Entry Point v2
import {
  state,
  APP_VERSION,
  initStore,
  subscribe,
  createSession,
  selectSession,
  getActiveModelMeta,
  applyPresetSelection,
  persistStore,
  notify,
} from './store.js';
import {
  checkConnection,
  syncPcConversations,
  loadPcConversation,
} from './api.js';
import { renderChat, initComposer } from './chat.js';
import { initSettings, openSettings, applyVisualSettings } from './settings.js';

function renderSidebar() {
  const list = document.getElementById('session-list');
  const dot = document.getElementById('conn-dot');
  const ver = document.getElementById('sidebar-version');
  const syncBtn = document.getElementById('btn-sync-pc');
  const remoteBtn = document.getElementById('btn-open-remote');
  const filterTabs = document.getElementById('session-filter-tabs');

  if (dot) dot.dataset.state = state.connState;
  if (ver) ver.textContent = APP_VERSION;
  if (syncBtn) syncBtn.classList.toggle('spinning', Boolean(state.isSyncing));
  if (remoteBtn) remoteBtn.hidden = !state.remoteControlUrl;

  const pcCount = state.sessions.filter((s) => s.source === 'pc').length;
  const localCount = state.sessions.length - pcCount;
  if (filterTabs) {
    for (const tab of filterTabs.querySelectorAll('.seg-btn')) {
      const f = tab.dataset.filter;
      tab.classList.toggle('active', f === state.sessionFilter);
      tab.setAttribute('aria-selected', f === state.sessionFilter ? 'true' : 'false');
      if (f === 'all') tab.textContent = `すべて (${state.sessions.length})`;
      else if (f === 'pc') tab.textContent = `PC (${pcCount})`;
      else if (f === 'local') tab.textContent = `iPad (${localCount})`;
    }
  }

  if (!list) return;

  const filtered = state.sessions.filter((s) => {
    if (state.sessionFilter === 'pc') return s.source === 'pc';
    if (state.sessionFilter === 'local') return s.source !== 'pc';
    return true;
  });

  list.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'session-empty';
    empty.textContent = state.sessionFilter === 'pc'
      ? 'PC 同期セッションはありません'
      : 'iPad の会話はまだありません';
    list.appendChild(empty);
    return;
  }

  for (const s of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'session-item' + (s.id === state.activeSessionId ? ' active' : '');

    const top = document.createElement('div');
    top.className = 'session-item-top';

    const title = document.createElement('span');
    title.className = 'session-item-title';
    title.textContent = s.title;
    top.appendChild(title);

    const badge = document.createElement('span');
    badge.className = s.source === 'pc' ? 'session-badge pc' : 'session-badge';
    badge.textContent = s.source === 'pc' ? 'PC' : 'iPad';
    top.appendChild(badge);

    const meta = document.createElement('span');
    meta.className = 'session-item-meta';
    const dt = new Date(s.updatedAt || Date.now());
    const count = s.messages?.length || s.remoteMessageCount || 0;
    meta.textContent = `${count}件 · ${dt.getMonth() + 1}/${dt.getDate()} ${dt.getHours()}:${String(dt.getMinutes()).padStart(2, '0')}`;

    btn.append(top, meta);
    btn.addEventListener('click', async () => {
      state.editingMsgIndex = null;
      selectSession(s.id);
      closeDrawer();
      if (s.source === 'pc' && s.conversationId && state.connState === 'online') {
        try {
          await loadPcConversation(s);
        } catch {
          // keep cached messages if fetch fails
        }
      }
    });
    list.appendChild(btn);
  }
}

function renderModePopover() {
  const modelSel = document.getElementById('popover-model-select');
  const effortSeg = document.getElementById('popover-effort-segment');
  const list = document.getElementById('popover-preset-list');
  const pop = document.getElementById('mode-popover');

  if (modelSel) {
    modelSel.innerHTML = '';
    for (const m of state.modelCatalog) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      if (m.id === state.activeModel) opt.selected = true;
      modelSel.appendChild(opt);
    }
  }

  if (effortSeg) {
    effortSeg.innerHTML = '';
    const meta = getActiveModelMeta();
    const efforts = meta?.efforts || ['low', 'medium', 'high'];
    if (!efforts.includes(state.activeEffort)) {
      state.activeEffort = efforts.includes('medium') ? 'medium' : efforts[0];
    }
    for (const ef of efforts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn' + (ef === state.activeEffort ? ' active' : '');
      btn.textContent = ef.charAt(0).toUpperCase() + ef.slice(1);
      btn.addEventListener('click', async () => {
        state.activeEffort = ef;
        await persistStore();
        notify();
      });
      effortSeg.appendChild(btn);
    }
  }

  if (list) {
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

      btn.addEventListener('click', () => {
        applyPresetSelection(p.id);
        if (pop && pop.hidePopover) pop.hidePopover();
      });
      list.appendChild(btn);
    }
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

function disablePinchZoom() {
  // iOS Safari ignores user-scalable=no; explicitly block pinch gesture events
  const prevent = (e) => e.preventDefault();
  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('gesturechange', prevent, { passive: false });
  document.addEventListener('gestureend', prevent, { passive: false });
}

function bindEvents() {
  document.getElementById('session-filter-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn || !btn.dataset.filter) return;
    state.sessionFilter = btn.dataset.filter;
    notify();
  });

  document.getElementById('btn-new-chat')?.addEventListener('click', () => {
    state.editingMsgIndex = null;
    if (state.sessionFilter === 'pc') state.sessionFilter = 'all';
    createSession('新しい会話');
    closeDrawer();
    document.getElementById('composer-input')?.focus();
  });

  document.getElementById('btn-sync-pc')?.addEventListener('click', () => {
    if (state.serverUrl) {
      syncPcConversations().catch(() => {});
    } else {
      openSettings('connection');
    }
  });

  document.getElementById('btn-open-remote')?.addEventListener('click', () => {
    if (state.remoteControlUrl) {
      window.open(state.remoteControlUrl, '_blank', 'noopener,noreferrer');
    }
  });

  document.getElementById('popover-model-select')?.addEventListener('change', async (e) => {
    state.activeModel = e.target.value;
    await persistStore();
    notify();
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
    openSettings('presets');
  });

  // Auto-sync PC conversations when returning to the iPad PWA from background
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.serverUrl && state.connState === 'online') {
      syncPcConversations().catch(() => {});
    }
  });

  // External keyboard shortcuts (Cmd+, Settings / Cmd+N New Chat)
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
      // ignore if unsupported
    }
  }
}

async function boot() {
  disablePinchZoom();

  subscribe(() => {
    renderSidebar();
    renderChat();
    renderModePopover();
  });

  initComposer();
  initSettings();
  bindEvents();

  await initStore();
  applyVisualSettings();
  await registerSW();
  if (state.serverUrl) {
    checkConnection();
  }
}

boot();
