// Chat canvas rendering & IME-safe composer
import {
  state,
  getActiveSession,
  getActivePreset,
  appendMessage,
  updateLastAssistantMessage,
  persistStore,
  notify,
} from './store.js';
import { sendChatPrompt } from './api.js';

const QUICK_PROMPTS = [
  '現在のワークスペース構成を要約して',
  'この設計の懸念点を厳格にレビューして',
  'iPad mini 向けの UI 改善案を3つ出して',
];

function renderSafeBody(container, text) {
  // Simple safe fenced-code splitter (no innerHTML injection)
  const parts = String(text || '').split(/(```[\s\S]*?```)/g);
  for (const part of parts) {
    if (part.startsWith('```') && part.endsWith('```')) {
      const codeText = part.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '');
      const pre = document.createElement('pre');
      pre.className = 'msg-code';
      const code = document.createElement('code');
      code.textContent = codeText;
      pre.appendChild(code);
      container.appendChild(pre);
    } else if (part) {
      const span = document.createElement('span');
      span.textContent = part;
      container.appendChild(span);
    }
  }
}

export function renderChat() {
  const session = getActiveSession();
  const preset = getActivePreset();
  const titleEl = document.getElementById('chat-title');
  const subtitleEl = document.getElementById('chat-subtitle');
  const modeLabel = document.getElementById('mode-pill-label');
  const inner = document.getElementById('messages-inner');
  const container = document.getElementById('messages-container');

  if (titleEl) titleEl.textContent = session ? session.title : '新しい会話';
  if (subtitleEl) subtitleEl.textContent = state.connInfo;
  if (modeLabel) modeLabel.textContent = preset ? preset.name : 'Default';
  if (!inner) return;

  inner.innerHTML = '';

  if (!session || !session.messages.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';

    const h2 = document.createElement('h2');
    h2.textContent = 'Antigravity Mini';
    const p = document.createElement('p');
    p.textContent =
      state.connState === 'online'
        ? '自宅PCに接続済みです。指示を入力してください。'
        : 'Apple HIG ベースの iPad mini リモート画面です。そのままデモ入力を試すか、設定から自宅PCを接続できます。';

    const chips = document.createElement('div');
    chips.className = 'quick-chips';
    for (const q of QUICK_PROMPTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-chip';
      btn.textContent = q;
      btn.addEventListener('click', () => submitText(q));
      chips.appendChild(btn);
    }

    empty.append(h2, p, chips);
    inner.appendChild(empty);
    return;
  }

  for (const msg of session.messages) {
    const wrap = document.createElement('article');
    wrap.className = `msg msg-${msg.role}`;

    if (msg.role === 'assistant' && msg.thought) {
      const details = document.createElement('details');
      details.className = 'msg-thought';
      const summary = document.createElement('summary');
      summary.textContent = '思考プロセス・コンテキスト';
      const body = document.createElement('div');
      body.className = 'msg-thought-body';
      body.textContent = msg.thought;
      details.append(summary, body);
      wrap.appendChild(details);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    if (msg.role === 'user') {
      bubble.textContent = msg.text;
    } else {
      renderSafeBody(bubble, msg.text || '…');
    }
    wrap.appendChild(bubble);
    inner.appendChild(wrap);
  }

  container.scrollTop = container.scrollHeight;
}

export async function submitText(rawText) {
  const text = (rawText || '').trim();
  if (!text || state.isSending) return;

  const session = getActiveSession();
  if (!session) return;

  state.isSending = true;
  appendMessage(session.id, { role: 'user', text, ts: Date.now() });
  appendMessage(session.id, { role: 'assistant', text: '考え中…', thought: '', ts: Date.now() });

  try {
    await sendChatPrompt(session.id, text, ({ thought, text: replyText }) => {
      updateLastAssistantMessage(session.id, { thought, text: replyText });
    });
  } catch (err) {
    updateLastAssistantMessage(session.id, {
      text: `通信エラーが発生しました: ${err.message}\n設定の接続URL・認証キーを確認してください。`,
    });
  } finally {
    state.isSending = false;
    await persistStore();
    notify();
  }
}

export function initComposer() {
  const form = document.getElementById('composer-form');
  const input = document.getElementById('composer-input');
  const sendBtn = document.getElementById('btn-send');
  if (!form || !input || !sendBtn) return;

  let isComposing = false;

  const syncHeight = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
    sendBtn.disabled = !input.value.trim() || state.isSending;
  };

  // Never touch DOM/selection during Japanese or Pinyin IME composition
  input.addEventListener('compositionstart', () => {
    isComposing = true;
  });
  input.addEventListener('compositionend', () => {
    isComposing = false;
    syncHeight();
  });

  input.addEventListener('input', () => {
    if (!isComposing) syncHeight();
  });

  // Cmd+Enter / Ctrl+Enter submits; Enter inserts newline cleanly on iPad mini
  input.addEventListener('keydown', (e) => {
    if (isComposing || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isComposing || state.isSending) return;
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    syncHeight();
    await submitText(text);
  });

  syncHeight();
}
