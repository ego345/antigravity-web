// Chat canvas rendering (Markdown + Copy/Edit actions + Attachments + IME-safe composer) v3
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

function copyText(text, btn, defaultLabel = 'コピー') {
  const done = () => {
    btn.textContent = 'コピー済み';
    setTimeout(() => { btn.textContent = defaultLabel; }, 1400);
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}

function fallbackCopy(text, cb) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  document.body.removeChild(ta);
  cb();
}

function appendInlineMarkdown(parent, text) {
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
      copyBtn.addEventListener('click', () => copyText(body, copyBtn, 'コピー'));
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

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        const hr = document.createElement('hr');
        hr.className = 'md-hr';
        container.appendChild(hr);
        i++;
        continue;
      }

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

export function renderAttachmentTray() {
  const tray = document.getElementById('attachment-tray');
  if (!tray) return;
  const items = state.pendingAttachments || [];
  tray.innerHTML = '';
  if (!items.length) {
    tray.hidden = true;
    return;
  }
  tray.hidden = false;
  items.forEach((att, idx) => {
    const chip = document.createElement('div');
    chip.className = 'att-chip';
    if (att.mime.startsWith('image/') && att.dataUrl) {
      const img = document.createElement('img');
      img.className = 'att-thumb';
      img.src = att.dataUrl;
      img.alt = att.name;
      chip.appendChild(img);
    }
    const name = document.createElement('span');
    name.className = 'att-name';
    name.textContent = att.name;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'att-remove';
    rm.setAttribute('aria-label', `${att.name}を削除`);
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      state.pendingAttachments.splice(idx, 1);
      notify();
    });
    chip.append(name, rm);
    tray.appendChild(chip);
  });
}

export function renderChat() {
  const session = getActiveSession();
  const modelMeta = getActiveModelMeta();
  const titleEl = document.getElementById('chat-title');
  const subtitleEl = document.getElementById('chat-subtitle');
  const modeLabel = document.getElementById('mode-pill-label');
  const inner = document.getElementById('messages-inner');
  const container = document.getElementById('messages-container');

  renderAttachmentTray();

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

  session.messages.forEach((msg, idx) => {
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

    // Inline editor for a sent user message
    if (msg.role === 'user' && state.editingMsgIndex === idx) {
      const editCard = document.createElement('div');
      editCard.className = 'inline-edit-card';

      const ta = document.createElement('textarea');
      ta.className = 'apple-textarea inline-edit-ta';
      ta.value = msg.text;

      let editComposing = false;
      ta.addEventListener('compositionstart', () => { editComposing = true; });
      ta.addEventListener('compositionend', () => { editComposing = false; });

      const btnRow = document.createElement('div');
      btnRow.className = 'apple-btn-row';
      btnRow.style.justifyContent = 'flex-end';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'apple-btn secondary';
      cancelBtn.textContent = 'キャンセル';
      cancelBtn.addEventListener('click', () => {
        state.editingMsgIndex = null;
        notify();
      });

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'apple-btn';
      saveBtn.textContent = '保存して再送信';
      saveBtn.addEventListener('click', async () => {
        if (editComposing || state.isSending) return;
        const edited = ta.value.trim();
        if (!edited) return;
        state.editingMsgIndex = null;
        // Trim messages from this index onward and resend cleanly
        session.messages = session.messages.slice(0, idx);
        await persistStore();
        await submitText(edited);
      });

      btnRow.append(cancelBtn, saveBtn);
      editCard.append(ta, btnRow);
      wrap.appendChild(editCard);
      inner.appendChild(wrap);
      requestAnimationFrame(() => ta.focus());
      return;
    }

    // Sent attachments preview on user message
    if (msg.role === 'user' && Array.isArray(msg.attachments) && msg.attachments.length) {
      const attRow = document.createElement('div');
      attRow.className = 'msg-attachments';
      for (const att of msg.attachments) {
        if (att.mime?.startsWith('image/') && att.dataUrl) {
          const img = document.createElement('img');
          img.className = 'msg-att-img';
          img.src = att.dataUrl;
          img.alt = att.name;
          attRow.appendChild(img);
        } else {
          const pill = document.createElement('span');
          pill.className = 'msg-att-pill';
          pill.textContent = att.name;
          attRow.appendChild(pill);
        }
      }
      wrap.appendChild(attRow);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    if (msg.role === 'user') {
      bubble.textContent = msg.text;
    } else {
      renderMarkdownBlocks(bubble, msg.text || '…');
    }
    wrap.appendChild(bubble);

    // Action Bar under User messages (Copy / Edit)
    if (msg.role === 'user') {
      const bar = document.createElement('div');
      bar.className = 'msg-actions msg-actions-user';

      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'msg-action-btn';
      cpBtn.textContent = 'コピー';
      cpBtn.addEventListener('click', () => copyText(msg.text || '', cpBtn, 'コピー'));

      const edBtn = document.createElement('button');
      edBtn.type = 'button';
      edBtn.className = 'msg-action-btn';
      edBtn.textContent = '編集';
      edBtn.addEventListener('click', () => {
        state.editingMsgIndex = idx;
        notify();
      });

      bar.append(cpBtn, edBtn);
      wrap.appendChild(bar);
    }

    // Action Bar + Meta under Assistant messages (Full Copy / Regenerate / Model & Tokens)
    if (msg.role === 'assistant') {
      const bar = document.createElement('div');
      bar.className = 'msg-actions';

      const cpBtn = document.createElement('button');
      cpBtn.type = 'button';
      cpBtn.className = 'msg-action-btn';
      cpBtn.textContent = '全文コピー';
      cpBtn.addEventListener('click', () => copyText(msg.text || '', cpBtn, '全文コピー'));
      bar.appendChild(cpBtn);

      const isLast = idx === session.messages.length - 1;
      if (isLast && !state.isSending) {
        const lastUser = [...session.messages].slice(0, idx).reverse().find((m) => m.role === 'user');
        if (lastUser) {
          const regenBtn = document.createElement('button');
          regenBtn.type = 'button';
          regenBtn.className = 'msg-action-btn';
          regenBtn.textContent = '再生成';
          regenBtn.addEventListener('click', async () => {
            session.messages.pop();
            await persistStore();
            await submitText(lastUser.text, true);
          });
          bar.appendChild(regenBtn);
        }
      }

      if (msg.model || msg.usage) {
        const meta = document.createElement('span');
        meta.className = 'msg-meta';
        const parts = [];
        if (msg.model) parts.push(msg.model);
        if (msg.usage) {
          const inT = msg.usage.input_tokens ?? 0;
          const outT = msg.usage.output_tokens ?? 0;
          if (inT || outT) parts.push(`in ${inT.toLocaleString()} / out ${outT.toLocaleString()}`);
        }
        meta.textContent = parts.join(' · ');
        bar.appendChild(meta);
      }

      wrap.appendChild(bar);
    }

    inner.appendChild(wrap);
  });

  if (state.editingMsgIndex === null) {
    container.scrollTop = container.scrollHeight;
  }
}

export async function submitText(rawText, isRegenerate = false) {
  const attachments = isRegenerate ? [] : [...(state.pendingAttachments || [])];
  const text = (rawText || '').trim() || (attachments.length ? '添付したファイルを確認してください。' : '');
  if (!text || state.isSending) return;

  const session = getActiveSession();
  if (!session) return;

  state.isSending = true;
  state.pendingAttachments = [];

  if (!isRegenerate) {
    appendMessage(session.id, {
      role: 'user',
      text,
      attachments: attachments.map((a) => ({
        name: a.name,
        mime: a.mime,
        dataUrl: a.mime.startsWith('image/') ? a.dataUrl : null,
      })),
      ts: Date.now(),
    });
  }

  appendMessage(session.id, {
    role: 'assistant',
    text: '考え中…',
    thought: '',
    model: `${state.activeModel}-${state.activeEffort}`,
    ts: Date.now(),
  });

  try {
    await sendChatPrompt(
      session.id,
      text,
      ({ thought, text: replyText, model, usage }) => {
        updateLastAssistantMessage(session.id, { thought, text: replyText, model, usage });
      },
      attachments
    );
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

function readFilesToAttachments(fileList) {
  const files = Array.from(fileList || []).slice(0, 8);
  for (const file of files) {
    const reader = new FileReader();
    reader.onload = () => {
      state.pendingAttachments.push({
        name: file.name || 'image.jpg',
        mime: file.type || 'application/octet-stream',
        size: file.size || 0,
        dataUrl: typeof reader.result === 'string' ? reader.result : '',
      });
      notify();
      const sendBtn = document.getElementById('btn-send');
      if (sendBtn && !state.isSending) sendBtn.disabled = false;
    };
    reader.readAsDataURL(file);
  }
}

export function initComposer() {
  const form = document.getElementById('composer-form');
  const input = document.getElementById('composer-input');
  const sendBtn = document.getElementById('btn-send');
  const attachPop = document.getElementById('attach-popover');
  const inPhoto = document.getElementById('input-photo');
  const inCamera = document.getElementById('input-camera');
  const inFile = document.getElementById('input-file');

  if (!form || !input || !sendBtn) return;

  let isComposing = false;

  const syncHeight = () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 160) + 'px';
    const hasContent = Boolean(input.value.trim()) || state.pendingAttachments.length > 0;
    sendBtn.disabled = !hasContent || state.isSending;
  };

  // Wire + attachment menu (Photos / Camera / Files)
  const triggerInput = (fileInput) => {
    if (attachPop && attachPop.hidePopover) attachPop.hidePopover();
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  };
  document.getElementById('btn-attach-photo')?.addEventListener('click', () => triggerInput(inPhoto));
  document.getElementById('btn-attach-camera')?.addEventListener('click', () => triggerInput(inCamera));
  document.getElementById('btn-attach-file')?.addEventListener('click', () => triggerInput(inFile));

  [inPhoto, inCamera, inFile].forEach((inp) => {
    inp?.addEventListener('change', () => {
      readFilesToAttachments(inp.files);
    });
  });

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
    if (!text && !state.pendingAttachments.length) return;
    input.value = '';
    syncHeight();
    await submitText(text);
  });

  syncHeight();
}
