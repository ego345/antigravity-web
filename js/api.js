// Backend API client v2 (Bidirectional PC sync + Model/Effort + SSE streaming)
import {
  state,
  getActivePreset,
  getActiveSession,
  mergePcConversations,
  notify,
  persistStore,
} from './store.js';

function cleanBaseUrl(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

function buildHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (state.authKey) h['X-Auth-Key'] = state.authKey;
  return h;
}

export async function checkConnection() {
  const base = cleanBaseUrl(state.serverUrl);
  if (!base) {
    state.connState = 'demo';
    state.connInfo = 'デモモード · PC未接続';
    notify();
    return { ok: false, mode: 'demo' };
  }
  try {
    const res = await fetch(`${base}/api/health`, {
      method: 'GET',
      headers: buildHeaders(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.connState = 'online';
    state.connInfo = `${data.engine || 'Antigravity'} · 接続済み`;
    if (data.workspace && !state.workspacePath) {
      state.workspacePath = data.workspace;
    }
    notify();

    // Load model catalog and PC conversations in background
    fetchModels().catch(() => {});
    syncPcConversations().catch(() => {});

    return { ok: true, data };
  } catch (err) {
    state.connState = 'error';
    state.connInfo = `接続エラー (${err.message})`;
    notify();
    return { ok: false, error: err.message };
  }
}

export async function fetchModels() {
  const base = cleanBaseUrl(state.serverUrl);
  if (!base) return null;
  const res = await fetch(`${base}/api/models`, {
    method: 'GET',
    headers: buildHeaders(),
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (Array.isArray(data.models) && data.models.length) {
    state.modelCatalog = data.models;
    notify();
  }
  return data;
}

export async function syncPcConversations() {
  const base = cleanBaseUrl(state.serverUrl);
  if (!base) return null;
  state.isSyncing = true;
  notify();
  try {
    const res = await fetch(`${base}/api/conversations?limit=30`, {
      method: 'GET',
      headers: buildHeaders(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    mergePcConversations(data.conversations || []);
    return data.conversations || [];
  } finally {
    state.isSyncing = false;
    notify();
  }
}

export async function loadPcConversation(session) {
  const base = cleanBaseUrl(state.serverUrl);
  if (!base || !session?.conversationId) return false;
  const res = await fetch(`${base}/api/conversations/${encodeURIComponent(session.conversationId)}`, {
    method: 'GET',
    headers: buildHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (Array.isArray(data.messages)) {
    session.messages = data.messages;
    session.title = data.title || session.title;
    session.loaded = true;
    await persistStore();
    notify();
    return true;
  }
  return false;
}

export async function syncRemoteConfig() {
  const base = cleanBaseUrl(state.serverUrl);
  if (!base) return null;
  const res = await fetch(`${base}/api/config`, {
    method: 'GET',
    headers: buildHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (Array.isArray(data.rules) && data.rules.length) {
    state.rules = data.rules;
  }
  if (Array.isArray(data.skills) && data.skills.length) {
    state.skills = data.skills;
  }
  await persistStore();
  notify();
  return data;
}

export async function pushRemoteRule(rule) {
  const base = cleanBaseUrl(state.serverUrl);
  if (!base) return { ok: false, demo: true };
  const res = await fetch(`${base}/api/config/rule`, {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(rule),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

export async function sendChatPrompt(sessionId, prompt, onChunk, attachments = []) {
  const base = cleanBaseUrl(state.serverUrl);
  const session = getActiveSession();
  const preset = getActivePreset();
  const activeRules = state.rules.filter((r) => r.enabled).map((r) => `[${r.name}]\n${r.content}`);
  const activeSkills = state.skills.filter((s) => s.enabled).map((s) => s.name);

  if (!base) {
    const demoThought = `Model: ${state.activeModel} (${state.activeEffort})\nPreset: ${preset.name}\nActive Rules: ${activeRules.length}\nAttachments: ${attachments.length}`;
    const attInfo = attachments.length
      ? `\n\n添付ファイル (${attachments.length}件): ${attachments.map((a) => `\`${a.name}\``).join(', ')}`
      : '';
    const demoText =
      `### デモモード応答（v3）\n\n` +
      `**${state.activeModel} (${state.activeEffort})** · プリセット \`${preset.name}\` で受け取りました：\n\n` +
      `> ${prompt}${attInfo}\n\n` +
      `- 下の **全文コピー** や送信済みメッセージの **編集・コピー** をそのまま試せます。\n` +
      `- 左下の **設定・カスタマイズ → 接続・同期** に PC 側 URL を入れると、オンライン PC と双方向同期します。`;
    onChunk({ thought: demoThought, text: demoText, model: `${state.activeModel}-${state.activeEffort}`, done: true });
    return;
  }

  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({
      session_id: sessionId,
      conversation_id: session?.conversationId || undefined,
      prompt,
      model: state.activeModel,
      effort: state.activeEffort,
      preset: preset?.id,
      system_instructions: [preset?.systemPrompt || '', ...activeRules].filter(Boolean).join('\n\n'),
      skills: activeSkills,
      workspace: state.workspacePath || undefined,
      attachments: attachments.length
        ? attachments.map((a) => ({ name: a.name, mime: a.mime, data_base64: a.dataUrl }))
        : undefined,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${errText}`);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accText = '';
    let accThought = '';
    let lastModel = `${state.activeModel}-${state.activeEffort}`;
    let lastUsage = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') break;
        try {
          const evt = JSON.parse(raw);
          if (evt.conversation_id && session && !session.conversationId) {
            session.conversationId = evt.conversation_id;
            session.source = 'pc';
          }
          if (evt.model) lastModel = evt.model;
          if (evt.usage) lastUsage = evt.usage;
          if (evt.thought) accThought += evt.thought;
          if (evt.token) accText += evt.token;
          if (evt.error) accText += `\n[Error] ${evt.error}`;
          onChunk({
            thought: accThought,
            text: accText,
            model: lastModel,
            usage: lastUsage,
            done: false,
          });
        } catch {
          // ignore malformed SSE line
        }
      }
    }
    onChunk({
      thought: accThought,
      text: accText || '(応答が空でした)',
      model: lastModel,
      usage: lastUsage,
      done: true,
    });
  } else {
    const data = await res.json();
    onChunk({
      thought: data.thought || '',
      text: data.text || data.error || '(応答が空でした)',
      done: true,
    });
  }
}
