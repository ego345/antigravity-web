// Apple Settings.app style 2-pane Modal Sheet v2
import {
  state,
  APP_VERSION,
  applyPresetSelection,
  persistStore,
  notify,
} from './store.js';
import {
  checkConnection,
  syncPcConversations,
  syncRemoteConfig,
  pushRemoteRule,
} from './api.js';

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
  pane.appendChild(el('div', 'group-label', 'オンライン PC 接続（双方向同期）'));
  const group = el('div', 'inset-group');

  const rowUrl = el('div', 'inset-row inset-row-col');
  rowUrl.appendChild(el('div', 'inset-row-title', '接続先 URL (HTTPS)'));
  const urlInput = el('input', 'apple-input');
  urlInput.type = 'url';
  urlInput.placeholder = 'https://xxxx.trycloudflare.com';
  urlInput.value = state.serverUrl;
  rowUrl.appendChild(urlInput);
  group.appendChild(rowUrl);

  const rowKey = el('div', 'inset-row inset-row-col');
  rowKey.appendChild(el('div', 'inset-row-title', '認証キー (AUTH_KEY)'));
  const keyInput = el('input', 'apple-input');
  keyInput.type = 'password';
  keyInput.placeholder = 'PC側で設定したパスフレーズ';
  keyInput.value = state.authKey;
  rowKey.appendChild(keyInput);
  rowKey.appendChild(el('div', 'inset-row-desc', 'iPad内のIndexedDBのみに保存され、GitHubには送信されません。'));
  group.appendChild(rowKey);

  const rowWs = el('div', 'inset-row inset-row-col');
  rowWs.appendChild(el('div', 'inset-row-title', '対象ワークスペース (任意)'));
  const wsInput = el('input', 'apple-input');
  wsInput.type = 'text';
  wsInput.placeholder = 'C:\\Users\\Verna\\Projects\\MyVR';
  wsInput.value = state.workspacePath;
  rowWs.appendChild(wsInput);
  group.appendChild(rowWs);

  pane.appendChild(group);

  pane.appendChild(el('div', 'group-label', '公式 Remote Control 併用（任意）'));
  const rcGroup = el('div', 'inset-group');
  const rowRc = el('div', 'inset-row inset-row-col');
  rowRc.appendChild(el('div', 'inset-row-title', '公式 Remote Control URL'));
  const rcInput = el('input', 'apple-input');
  rcInput.type = 'url';
  rcInput.placeholder = 'https://antigravity.google.com/r/...';
  rcInput.value = state.remoteControlUrl;
  rowRc.appendChild(rcInput);
  rowRc.appendChild(el('div', 'inset-row-desc', '設定すると左サイドバー下部に「公式 Remote Control」1タップ起動ボタンが表示されます。'));
  rcGroup.appendChild(rowRc);
  pane.appendChild(rcGroup);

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
    state.remoteControlUrl = rcInput.value.trim();
    await persistStore();
    notify();
    statusLine.textContent = '接続を確認中…';
    const res = await checkConnection();
    statusLine.textContent = res.ok
      ? `接続成功: ${state.connInfo}`
      : state.serverUrl
        ? `接続失敗: ${res.error || '応答なし'}`
        : 'デモモードに切り替えました';
  });

  const syncPcBtn = el('button', 'apple-btn secondary', 'PC 会話を今すぐ同期');
  syncPcBtn.type = 'button';
  syncPcBtn.addEventListener('click', async () => {
    statusLine.textContent = 'PC の会話一覧を取得中…';
    try {
      const list = await syncPcConversations();
      statusLine.textContent = `PC 会話を ${(list || []).length} 件同期しました。`;
    } catch (e) {
      statusLine.textContent = `同期エラー: ${e.message}`;
    }
  });

  const syncCfgBtn = el('button', 'apple-btn secondary', '.agents 設定を取得');
  syncCfgBtn.type = 'button';
  syncCfgBtn.addEventListener('click', async () => {
    try {
      await syncRemoteConfig();
      statusLine.textContent = 'PC 側の Rules / Skills を同期しました。';
    } catch (e) {
      statusLine.textContent = `同期エラー: ${e.message}`;
    }
  });

  btnRow.append(saveBtn, syncPcBtn, syncCfgBtn);
  pane.appendChild(btnRow);
}

function renderPresetsTab(pane) {
  const headerRow = el('div', 'apple-btn-row');
  headerRow.style.justifyContent = 'space-between';
  headerRow.style.alignItems = 'center';
  headerRow.style.marginBottom = '12px';
  headerRow.appendChild(el('div', 'group-label', 'プリセット（完全カスタム）'));

  const addBtn = el('button', 'apple-btn', '＋ 新規プリセット');
  addBtn.type = 'button';
  addBtn.addEventListener('click', async () => {
    const id = 'preset-' + Date.now().toString(36);
    state.presets.push({
      id,
      name: '新しいプリセット',
      desc: 'カスタム用途の説明',
      model: state.activeModel,
      effort: state.activeEffort,
      systemPrompt: '',
    });
    state.activePresetId = id;
    await persistStore();
    notify();
    renderSettings();
  });
  headerRow.appendChild(addBtn);
  pane.appendChild(headerRow);

  for (const preset of state.presets) {
    const group = el('div', 'inset-group');

    // Top bar: Select & Delete
    const head = el('div', 'inset-row');
    const titleWrap = el('div');
    titleWrap.appendChild(el('div', 'inset-row-title', preset.name || '無題'));
    titleWrap.appendChild(el('div', 'inset-row-desc', `${preset.model || state.activeModel} · ${preset.effort || state.activeEffort}`));

    const actions = el('div', 'apple-btn-row');
    const selectBtn = el(
      'button',
      preset.id === state.activePresetId ? 'apple-btn' : 'apple-btn secondary',
      preset.id === state.activePresetId ? '使用中' : '適用'
    );
    selectBtn.type = 'button';
    selectBtn.addEventListener('click', () => {
      applyPresetSelection(preset.id);
      renderSettings();
    });
    actions.appendChild(selectBtn);

    if (state.presets.length > 1) {
      const delBtn = el('button', 'apple-btn danger', '削除');
      delBtn.type = 'button';
      delBtn.addEventListener('click', async () => {
        state.presets = state.presets.filter((p) => p.id !== preset.id);
        if (state.activePresetId === preset.id) {
          state.activePresetId = state.presets[0].id;
        }
        await persistStore();
        notify();
        renderSettings();
      });
      actions.appendChild(delBtn);
    }

    head.append(titleWrap, actions);
    group.appendChild(head);

    // Name & Description
    const nameRow = el('div', 'inset-row inset-row-col');
    nameRow.appendChild(el('div', 'inset-row-desc', 'プリセット名'));
    const nameIn = el('input', 'apple-input');
    nameIn.value = preset.name || '';
    nameIn.addEventListener('change', async () => {
      preset.name = nameIn.value.trim() || '無題';
      await persistStore();
      notify();
      renderSettings();
    });
    nameRow.appendChild(nameIn);

    nameRow.appendChild(el('div', 'inset-row-desc', '説明'));
    const descIn = el('input', 'apple-input');
    descIn.value = preset.desc || '';
    descIn.addEventListener('change', async () => {
      preset.desc = descIn.value.trim();
      await persistStore();
      notify();
    });
    nameRow.appendChild(descIn);
    group.appendChild(nameRow);

    // Model & Effort
    const modelRow = el('div', 'inset-row inset-row-col');
    modelRow.appendChild(el('div', 'inset-row-desc', 'モデル ＆ 使用量（推論強度）'));
    const modelSelect = el('select', 'apple-select');
    for (const m of state.modelCatalog) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      if (m.id === (preset.model || state.activeModel)) opt.selected = true;
      modelSelect.appendChild(opt);
    }
    modelSelect.addEventListener('change', async () => {
      preset.model = modelSelect.value;
      if (preset.id === state.activePresetId) state.activeModel = preset.model;
      await persistStore();
      notify();
      renderSettings();
    });

    const effortSelect = el('select', 'apple-select');
    const meta = state.modelCatalog.find((m) => m.id === (preset.model || state.activeModel)) || state.modelCatalog[0];
    for (const ef of meta.efforts) {
      const opt = document.createElement('option');
      opt.value = ef;
      opt.textContent = ef.toUpperCase();
      if (ef === (preset.effort || state.activeEffort)) opt.selected = true;
      effortSelect.appendChild(opt);
    }
    effortSelect.addEventListener('change', async () => {
      preset.effort = effortSelect.value;
      if (preset.id === state.activePresetId) state.activeEffort = preset.effort;
      await persistStore();
      notify();
    });

    modelRow.append(modelSelect, effortSelect);
    group.appendChild(modelRow);

    // System Prompt
    const promptRow = el('div', 'inset-row inset-row-col');
    promptRow.appendChild(el('div', 'inset-row-desc', 'システム指示（System Prompt）'));
    const ta = el('textarea', 'apple-textarea');
    ta.value = preset.systemPrompt || '';
    ta.placeholder = 'このプリセットで AI に守らせたい役割・口調・視点を記述…';
    ta.addEventListener('change', async () => {
      preset.systemPrompt = ta.value;
      await persistStore();
      notify();
    });
    promptRow.appendChild(ta);
    group.appendChild(promptRow);

    pane.appendChild(group);
  }
}

function renderRulesTab(pane) {
  const headerRow = el('div', 'apple-btn-row');
  headerRow.style.justifyContent = 'space-between';
  headerRow.style.alignItems = 'center';
  headerRow.style.marginBottom = '12px';
  headerRow.appendChild(el('div', 'group-label', 'Rules (AGENTS.md / .agents/rules)'));

  const addBtn = el('button', 'apple-btn', '＋ ルール追加');
  addBtn.type = 'button';
  addBtn.addEventListener('click', async () => {
    state.rules.push({
      id: 'rule-' + Date.now().toString(36),
      name: 'custom-rule',
      enabled: true,
      content: '',
    });
    await persistStore();
    notify();
    renderSettings();
  });
  headerRow.appendChild(addBtn);
  pane.appendChild(headerRow);

  for (const rule of state.rules) {
    const group = el('div', 'inset-group');

    const top = el('div', 'inset-row');
    const nameIn = el('input', 'apple-input');
    nameIn.value = rule.name;
    nameIn.style.maxWidth = '240px';
    nameIn.addEventListener('change', async () => {
      rule.name = nameIn.value.trim() || 'rule';
      await persistStore();
      notify();
    });
    top.append(
      nameIn,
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

    const rowBtns = el('div', 'apple-btn-row');
    if (state.serverUrl) {
      const pushBtn = el('button', 'apple-btn secondary', 'PC 側のルールに反映');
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
      rowBtns.appendChild(pushBtn);
    }
    const delBtn = el('button', 'apple-btn danger', '削除');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      state.rules = state.rules.filter((r) => r.id !== rule.id);
      await persistStore();
      notify();
      renderSettings();
    });
    rowBtns.appendChild(delBtn);
    editor.appendChild(rowBtns);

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
      applyVisualSettings();
      await persistStore();
      renderSettings();
    });
    row.appendChild(btn);
    group.appendChild(row);
  }
  pane.appendChild(group);

  // Typography & Margin controls
  pane.appendChild(el('div', 'group-label', '文字サイズ・行間隔・横の余白'));
  const typoGroup = el('div', 'inset-group');

  const addSlider = (labelText, min, max, step, getVal, fmt, onSet) => {
    const row = el('div', 'inset-row inset-row-col');
    const top = el('div');
    top.style.display = 'flex';
    top.style.justifyContent = 'space-between';
    top.appendChild(el('div', 'inset-row-title', labelText));
    const valEl = el('div', 'inset-row-val', fmt(getVal()));
    top.appendChild(valEl);

    const range = el('input', 'apple-range');
    range.type = 'range';
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);
    range.value = String(getVal());
    range.addEventListener('input', () => {
      const v = Number(range.value);
      onSet(v);
      valEl.textContent = fmt(v);
      applyVisualSettings();
    });
    range.addEventListener('change', () => persistStore());

    row.append(top, range);
    typoGroup.appendChild(row);
  };

  addSlider('文字の大きさ', 13, 20, 0.5, () => state.fontSize, (v) => `${v}px`, (v) => { state.fontSize = v; });
  addSlider('行間隔', 1.35, 2.0, 0.05, () => state.lineHeight, (v) => v.toFixed(2), (v) => { state.lineHeight = v; });
  addSlider('横の余白', 12, 64, 4, () => state.horizontalPadding, (v) => `${v}px`, (v) => { state.horizontalPadding = v; });

  const previewRow = el('div', 'inset-row inset-row-col');
  previewRow.appendChild(el('div', 'inset-row-desc', 'プレビュー'));
  const preview = el(
    'div',
    'typo-preview',
    '余白と行間隔のバランスを iPad mini の画面で見ながらリアルタイムに調整できます。'
  );
  previewRow.appendChild(preview);

  const resetRow = el('div', 'inset-row');
  resetRow.appendChild(el('div', 'inset-row-desc', '標準値（15.5px / 1.68 / 20px）に戻す'));
  const resetBtn = el('button', 'apple-btn secondary', 'リセット');
  resetBtn.type = 'button';
  resetBtn.addEventListener('click', async () => {
    state.fontSize = 15.5;
    state.lineHeight = 1.68;
    state.horizontalPadding = 20;
    applyVisualSettings();
    await persistStore();
    renderSettings();
  });
  resetRow.appendChild(resetBtn);

  typoGroup.append(previewRow, resetRow);
  pane.appendChild(typoGroup);

  // Cache reload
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

export function applyVisualSettings() {
  const root = document.documentElement;
  if (state.theme === 'auto') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', state.theme);
  }
  root.style.setProperty('--msg-font-size', `${state.fontSize}px`);
  root.style.setProperty('--msg-line-height', String(state.lineHeight));
  root.style.setProperty('--canvas-pad-x', `${state.horizontalPadding}px`);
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
