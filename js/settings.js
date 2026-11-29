// Apple Settings.app style 2-pane Modal Sheet
import { state, APP_VERSION, persistStore, notify } from './store.js';
import { checkConnection, syncRemoteConfig, pushRemoteRule } from './api.js';

let currentTab = 'connection';

export function openSettings(tab = 'connection') {
  currentTab = tab;
  const dialog = document.getElementById('settings-dialog');
  if (!dialog) return;
  renderSettings();
  if (!dialog.open) dialog.showModal();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createSwitch(checked, onChange) {
  const label = el('label', 'apple-switch');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = Boolean(checked);
  input.addEventListener('change', () => onChange(input.checked));
  const track = el('span', 'apple-switch-track');
  label.append(input, track);
  return label;
}

function renderConnectionTab(pane) {
  pane.appendChild(el('div', 'group-label', '自宅 Windows PC ブリッジ'));

  const group = el('div', 'inset-group');

  // Server URL
  const rowUrl = el('div', 'inset-row inset-row-col');
  rowUrl.appendChild(el('div', 'inset-row-title', '接続先 URL (HTTPS)'));
  const urlInput = el('input', 'apple-input');
  urlInput.type = 'url';
  urlInput.placeholder = 'https://xxxx.trycloudflare.com';
  urlInput.value = state.serverUrl;
  rowUrl.appendChild(urlInput);
  rowUrl.appendChild(el('div', 'inset-row-desc', '空欄のままにするとオフラインのデモモードで動作します。'));
  group.appendChild(rowUrl);

  // Auth Key
  const rowKey = el('div', 'inset-row inset-row-col');
  rowKey.appendChild(el('div', 'inset-row-title', '認証キー (AUTH_KEY)'));
  const keyInput = el('input', 'apple-input');
  keyInput.type = 'password';
  keyInput.placeholder = 'PC側で設定したパスフレーズ';
  keyInput.value = state.authKey;
  rowKey.appendChild(keyInput);
  rowKey.appendChild(el('div', 'inset-row-desc', 'iPad内のIndexedDBのみに保存され、GitHubには一切送信されません。'));
  group.appendChild(rowKey);

  // Workspace Path
  const rowWs = el('div', 'inset-row inset-row-col');
  rowWs.appendChild(el('div', 'inset-row-title', '対象ワークスペース (任意)'));
  const wsInput = el('input', 'apple-input');
  wsInput.type = 'text';
  wsInput.placeholder = 'C:\\Users\\Verna\\Projects\\MyVR';
  wsInput.value = state.workspacePath;
  rowWs.appendChild(wsInput);
  group.appendChild(rowWs);

  pane.appendChild(group);

  const statusLine = el('div', 'inset-row-desc', `現在の状態: ${state.connInfo}`);
  statusLine.style.margin = '0 0 12px 12px';
  pane.appendChild(statusLine);

  const btnRow = el('div', 'apple-btn-row');
  const saveBtn = el('button', 'apple-btn', '保存して接続テスト');
  saveBtn.type = 'button';
  saveBtn.addEventListener('click', async () => {
    state.serverUrl = urlInput.value.trim();
    state.authKey = keyInput.value.trim();
    state.workspacePath = wsInput.value.trim();
    await persistStore();
    statusLine.textContent = '接続を確認中…';
    const res = await checkConnection();
    statusLine.textContent = res.ok
      ? `接続成功: ${state.connInfo}`
      : state.serverUrl
        ? `接続失敗: ${res.error || '応答なし'}`
        : 'デモモードに切り替えました';
  });

  const syncBtn = el('button', 'apple-btn secondary', 'PCの .agents 設定を読み込む');
  syncBtn.type = 'button';
  syncBtn.addEventListener('click', async () => {
    try {
      await syncRemoteConfig();
      statusLine.textContent = 'PC側の Rules / Skills を同期しました。';
    } catch (e) {
      statusLine.textContent = `同期エラー: ${e.message}`;
    }
  });

  btnRow.append(saveBtn, syncBtn);
  pane.appendChild(btnRow);
}

function renderPresetsTab(pane) {
  pane.appendChild(el('div', 'group-label', 'モードプリセット'));
  for (const preset of state.presets) {
    const group = el('div', 'inset-group');

    const head = el('div', 'inset-row');
    const info = el('div');
    info.appendChild(el('div', 'inset-row-title', preset.name));
    info.appendChild(el('div', 'inset-row-desc', preset.desc));

    const selectBtn = el(
      'button',
      preset.id === state.activePresetId ? 'apple-btn' : 'apple-btn secondary',
      preset.id === state.activePresetId ? '使用中' : '選択'
    );
    selectBtn.type = 'button';
    selectBtn.addEventListener('click', async () => {
      state.activePresetId = preset.id;
      await persistStore();
      notify();
      renderSettings();
    });
    head.append(info, selectBtn);
    group.appendChild(head);

    const body = el('div', 'inset-row inset-row-col');
    const ta = el('textarea', 'apple-textarea');
    ta.value = preset.systemPrompt;
    ta.addEventListener('change', async () => {
      preset.systemPrompt = ta.value;
      await persistStore();
      notify();
    });
    body.appendChild(ta);
    group.appendChild(body);

    pane.appendChild(group);
  }
}

function renderRulesTab(pane) {
  pane.appendChild(el('div', 'group-label', 'Rules (AGENTS.md / .agents/rules)'));
  for (const rule of state.rules) {
    const group = el('div', 'inset-group');

    const top = el('div', 'inset-row');
    top.appendChild(el('div', 'inset-row-title', rule.name));
    top.appendChild(
      createSwitch(rule.enabled, async (val) => {
        rule.enabled = val;
        await persistStore();
        notify();
      })
    );
    group.appendChild(top);

    const editor = el('div', 'inset-row inset-row-col');
    const ta = el('textarea', 'apple-textarea');
    ta.value = rule.content;
    ta.addEventListener('change', async () => {
      rule.content = ta.value;
      await persistStore();
      notify();
    });
    editor.appendChild(ta);

    if (state.serverUrl) {
      const pushBtn = el('button', 'apple-btn secondary', 'PC側のルールに反映');
      pushBtn.type = 'button';
      pushBtn.addEventListener('click', async () => {
        pushBtn.textContent = '送信中…';
        try {
          await pushRemoteRule(rule);
          pushBtn.textContent = '反映しました';
        } catch (e) {
          pushBtn.textContent = `失敗: ${e.message}`;
        }
      });
      editor.appendChild(pushBtn);
    }

    group.appendChild(editor);
    pane.appendChild(group);
  }
}

function renderSkillsTab(pane) {
  pane.appendChild(el('div', 'group-label', 'Skills (.agents/skills)'));
  const group = el('div', 'inset-group');
  for (const skill of state.skills) {
    const row = el('div', 'inset-row');
    const info = el('div');
    info.appendChild(el('div', 'inset-row-title', skill.name));
    info.appendChild(el('div', 'inset-row-desc', skill.desc || ''));
    row.append(
      info,
      createSwitch(skill.enabled, async (val) => {
        skill.enabled = val;
        await persistStore();
        notify();
      })
    );
    group.appendChild(row);
  }
  pane.appendChild(group);
}

function renderAppearanceTab(pane) {
  pane.appendChild(el('div', 'group-label', '外観テーマ'));
  const group = el('div', 'inset-group');

  const themes = [
    { id: 'auto', label: 'システムに合わせる (Auto)' },
    { id: 'light', label: 'ライト (Light)' },
    { id: 'dark', label: 'ダーク (Dark)' },
  ];

  for (const t of themes) {
    const row = el('div', 'inset-row');
    row.appendChild(el('div', 'inset-row-title', t.label));
    const btn = el(
      'button',
      state.theme === t.id ? 'apple-btn' : 'apple-btn secondary',
      state.theme === t.id ? '適用中' : '切替'
    );
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      state.theme = t.id;
      applyTheme();
      await persistStore();
      renderSettings();
    });
    row.appendChild(btn);
    group.appendChild(row);
  }
  pane.appendChild(group);

  pane.appendChild(el('div', 'group-label', 'PWA キャッシュ'));
  const cacheGroup = el('div', 'inset-group');
  const cacheRow = el('div', 'inset-row');
  const info = el('div');
  info.appendChild(el('div', 'inset-row-title', '最新バージョンを再読み込み'));
  info.appendChild(el('div', 'inset-row-desc', 'GitHub Pages 更新後に古い画面が残る場合に使用します'));
  const reloadBtn = el('button', 'apple-btn secondary', '再読込');
  reloadBtn.type = 'button';
  reloadBtn.addEventListener('click', async () => {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    location.reload();
  });
  cacheRow.append(info, reloadBtn);
  cacheGroup.appendChild(cacheRow);
  pane.appendChild(cacheGroup);

  pane.appendChild(el('div', 'version-footer', `Antigravity Mini · Version ${APP_VERSION}`));
}

export function applyTheme() {
  const root = document.documentElement;
  if (state.theme === 'auto') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', state.theme);
  }
}

export function renderSettings() {
  const nav = document.getElementById('settings-nav');
  const pane = document.getElementById('settings-pane');
  if (!nav || !pane) return;

  for (const item of nav.querySelectorAll('.settings-nav-item')) {
    item.classList.toggle('active', item.dataset.tab === currentTab);
  }

  pane.innerHTML = '';
  if (currentTab === 'connection') renderConnectionTab(pane);
  else if (currentTab === 'presets') renderPresetsTab(pane);
  else if (currentTab === 'rules') renderRulesTab(pane);
  else if (currentTab === 'skills') renderSkillsTab(pane);
  else renderAppearanceTab(pane);
}

export function initSettings() {
  const nav = document.getElementById('settings-nav');
  const dialog = document.getElementById('settings-dialog');
  if (nav) {
    nav.addEventListener('click', (e) => {
      const btn = e.target.closest('.settings-nav-item');
      if (!btn) return;
      currentTab = btn.dataset.tab;
      renderSettings();
    });
  }

  // Safari fallback for <dialog closedby="any"> light dismiss (per modern-web-guidance)
  if (dialog && !('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) dialog.close();
    });
  }
}
