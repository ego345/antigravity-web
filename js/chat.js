// Chat canvas rendering (XSS-safe Markdown renderer + IME-safe composer) v2
import {
  state,
  getActiveSession,
  getActiveModelMeta,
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

function appendInlineMarkdown(parent, text) {
  // Parse inline: `code`, **bold**, *italic*, [label](https://...)
  const regex = /(`[^`]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
  let lastIdx = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'md-inline-code';
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const em = document.createElement('em');
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (m) {
        const a = document.createElement('a');
        a.className = 'md-link';
        a.href = m[2];
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = m[1];
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(token));
      }
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

function renderMarkdownBlocks(container, rawText) {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  const segments = text.split(/(```[^\n]*\n[\s\S]*?```)/g);

  for (const seg of segments) {
    if (seg.startsWith('```') && seg.endsWith('```')) {
      const firstNl = seg.indexOf('\n');
      const lang = firstNl > 3 ? seg.slice(3, firstNl).trim() : 'code';
      const body = firstNl >= 0 ? seg.slice(firstNl + 1, -3).replace(/\n$/, '') : seg.slice(3, -3);

      const card = document.createElement('div');
      card.className = 'code-card';
      const head = document.createElement('div');
      head.className = 'code-card-head';
      const langSpan = document.createElement('span');
      langSpan.textContent = lang || 'code';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn';
      copyBtn.textContent = 'コピー';
      copyBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(body).then(() => {
          copyBtn.textContent = 'コピー済み';
          setTimeout(() => { copyBtn.textContent = 'コピー'; }, 1400);
        }).catch(() => {});
      });
      head.append(langSpan, copyBtn);

      const pre = document.createElement('pre');
      pre.className = 'msg-code';
      const code = document.createElement('code');
      code.textContent = body;
      pre.appendChild(code);

      card.append(head, pre);
      container.appendChild(card);
      continue;
    }

    const lines = seg.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        const hr = document.createElement('hr');
        hr.className = 'md-hr';
        container.appendChild(hr);
        i++;
        continue;
      }

      // Headings (# .. ####)
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        const h = document.createElement(`h${Math.min(level + 1, 5)}`);
        h.className = `md-h${level}`;
        appendInlineMarkdown(h, hMatch[2].trim());
        container.appendChild(h);
        i++;
        continue;
      }

      // Markdown table
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const parseRow = (r) =>
          r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        const wrap = document.createElement('div');
        wrap.className = 'md-table-wrap';
        const table = document.createElement('table');
        table.className = 'md-table';
        const thead = document.createElement('thead');
        const trH = document.createElement('tr');
        for (const h of headers) {
          const th = document.createElement('th');
          appendInlineMarkdown(th, h);
          trH.appendChild(th);
        }
        thead.appendChild(trH);
        const tbody = document.createElement('tbody');
        for (const r of rows) {
          const tr = document.createElement('tr');
          for (const c of r) {
            const td = document.createElement('td');
            appendInlineMarkdown(td, c);
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.append(thead, tbody);
        wrap.appendChild(table);
        container.appendChild(wrap);
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        const bq = document.createElement('blockquote');
        bq.className = 'md-quote';
        appendInlineMarkdown(bq, qLines.join('\n'));
        container.appendChild(bq);
        continue;
      }

      // Unordered list
      if (/^[-*•]\s+/.test(trimmed)) {
        const ul = document.createElement('ul');
        ul.className = 'md-list';
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          const li = document.createElement('li');
          appendInlineMarkdown(li, lines[i].trim().replace(/^[-*•]\s+/, ''));
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const ol = document.createElement('ol');
        ol.className = 'md-list';
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          const li = document.createElement('li');
          appendInlineMarkdown(li, lines[i].trim().replace(/^\d+\.\s+/, ''));
          ol.appendChild(li);
          i++;
        }
        container.appendChild(ol);
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>\s?|(-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())
      ) {
        pLines.push(lines[i]);
        i++;
      }
      const p = document.createElement('p');
      p.className = 'md-p';
      pLines.forEach((pl, idx) => {
        if (idx > 0) p.appendChild(document.createElement('br'));
        appendInlineMarkdown(p, pl);
      });
      container.appendChild(p);
    }
  }
}

export function renderChat() {
  const session = getActiveSession();
  const modelMeta = getActiveModelMeta();
  const titleEl = document.getElementById('chat-title');
  const subtitleEl = document.getElementById('chat-subtitle');
  const modeLabel = document.getElementById('mode-pill-label');
  const inner = document.getElementById('messages-inner');
  const container = document.getElementById('messages-container');

  if (titleEl) titleEl.textContent = session ? session.title : '新しい会話';
  if (subtitleEl) {
    const syncTag = session?.source === 'pc' ? ' · PC同期' : '';
    subtitleEl.textContent = `${state.connInfo}${syncTag}`;
  }
  if (modeLabel) {
    const shortModel = (modelMeta?.label || state.activeModel)
      .replace('Gemini 4 ', '')
      .replace('Gemini 3.8 ', '')
      .replace('Claude ', '');
    const effortCap = state.activeEffort.charAt(0).toUpperCase() + state.activeEffort.slice(1);
    modeLabel.textContent = `${shortModel} · ${effortCap}`;
  }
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
        ? 'オンライン PC に接続済みです。左サイドバーから PC の会話を選ぶか、このまま新しい指示を入力してください。'
        : 'Apple HIG ベースの iPad mini リモート画面です。設定から自宅 PC を接続すると、双方向同期と Gemini 4 Neon が使えます。';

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
      renderMarkdownBlocks(bubble, msg.text || '…');
    }
    wrap.appendChild(bubble);

    if (msg.role === 'assistant' && (msg.model || msg.usage)) {
      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const parts = [];
      if (msg.model) parts.push(msg.model);
      if (msg.usage) {
        const inT = msg.usage.input_tokens ?? 0;
        const outT = msg.usage.output_tokens ?? 0;
        if (inT || outT) parts.push(`in ${inT.toLocaleString()} / out ${outT.toLocaleString()}`);
      }
      meta.textContent = parts.join(' · ');
      wrap.appendChild(meta);
    }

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
  appendMessage(session.id, {
    role: 'assistant',
    text: '考え中…',
    thought: '',
    model: `${state.activeModel}-${state.activeEffort}`,
    ts: Date.now(),
  });

  try {
    await sendChatPrompt(session.id, text, ({ thought, text: replyText, model, usage }) => {
      updateLastAssistantMessage(session.id, { thought, text: replyText, model, usage });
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
