// Backend API client (Home Windows PC bridge + graceful local Demo mode)
import { state, getActivePreset, notify, persistStore } from './store.js';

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
    return { ok: true, data };
  } catch (err) {
    state.connState = 'error';
    state.connInfo = `接続エラー (${err.message})`;
    notify();
    return { ok: false, error: err.message };
  }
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

export async function sendChatPrompt(sessionId, prompt, onChunk) {
  const base = cleanBaseUrl(state.serverUrl);
  const preset = getActivePreset();
  const activeRules = state.rules.filter((r) => r.enabled).map((r) => `[${r.name}]\n${r.content}`);
  const activeSkills = state.skills.filter((s) => s.enabled).map((s) => s.name);

  // If no home PC server URL is configured yet, respond in Apple-clean Demo Mode
  if (!base) {
    const demoThought = `Mode: ${preset.name}\nActive Rules: ${activeRules.length}\nActive Skills: ${activeSkills.join(', ') || 'none'}`;
    const demoText =
      `現在 **デモモード** で動作しています（iPad miniのUI・IME入力・設定シートをすぐ確認できます）。\n\n` +
      `入力を受け取りました：\n「${prompt}」\n\n` +
      `自宅Windows PCのサーバーを接続するには、左下の **「設定・カスタマイズ」→「接続・ホスト」** に PC側の接続URLと認証キーを入力してください。`;
    onChunk({ thought: demoThought, text: demoText, done: true });
    return;
  }

  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify({
      session_id: sessionId,
      prompt,
      preset: preset.id,
      system_instructions: [preset.systemPrompt, ...activeRules].join('\n\n'),
      skills: activeSkills,
      workspace: state.workspacePath || undefined,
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
          if (evt.thought) accThought += evt.thought;
          if (evt.token) accText += evt.token;
          if (evt.error) accText += `\n[Error] ${evt.error}`;
          onChunk({ thought: accThought, text: accText, done: false });
        } catch {
          // ignore malformed SSE line
        }
      }
    }
    onChunk({ thought: accThought, text: accText || '(応答が空でした)', done: true });
  } else {
    const data = await res.json();
    onChunk({
      thought: data.thought || '',
      text: data.text || data.error || '(応答が空でした)',
      done: true,
    });
  }
}
