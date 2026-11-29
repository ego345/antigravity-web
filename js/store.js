// Central reactive store (The Memo pattern: S.subscribe)
import { dbGet, dbSet } from './db.js';

export const APP_VERSION = 'v1';

const DEFAULT_PRESETS = [
  {
    id: 'spatial-vr',
    name: 'Spatial VR',
    desc: 'Unity・空間設計・リアルタイム3D開発向け',
    systemPrompt: '空間設計とUnityリアルタイム3Dの視点で、結論→理由→次の一手の順に簡潔に回答する。',
  },
  {
    id: 'strict-review',
    name: 'Strict Review',
    desc: 'アーキテクチャ・設計の厳格レビュー',
    systemPrompt: '厳格なレビュアーとして懸念点・エッジケース・代案をはっきり指摘する。',
  },
  {
    id: 'minimal-think',
    name: 'Minimal Think',
    desc: '哲学・芸術・構想の壁打ちモード',
    systemPrompt: 'デザインの意図や思想的背景に触れつつ、簡潔で本質的な対話を行う。',
  },
];

const DEFAULT_RULES = [
  {
    id: 'rule-global',
    name: 'グローバル基本ルール',
    enabled: true,
    content: '結論→理由→具体的な次の一手の順で回答。確認なしでの破壊的変更は禁止。',
  },
  {
    id: 'rule-apple-ui',
    name: 'Apple HIG UI方針',
    enabled: true,
    content: 'iPad mini縦画面(744x1133)を基準に、余白と明度差で階層を表現する。',
  },
];

const DEFAULT_SKILLS = [
  { id: 'skill-unity', name: 'unity-spatial-design', enabled: true, desc: 'Unity空間VR設計・シェーダー・配置検証' },
  { id: 'skill-review', name: 'strict-code-review', enabled: true, desc: '設計破綻・パフォーマンス・セキュリティ監査' },
  { id: 'skill-pwa', name: 'ipad-mini-pwa', enabled: true, desc: 'ノービルドPWA・iPadOS IME保護チェック' },
];

export const state = {
  // Connection settings (stored locally on iPad only — never pushed to Git)
  serverUrl: '',
  authKey: '',
  workspacePath: '',
  connState: 'demo', // 'demo' | 'online' | 'error'
  connInfo: 'デモモード · 未接続',

  // Appearance
  theme: 'auto', // 'auto' | 'light' | 'dark'

  // Customizations
  activePresetId: 'spatial-vr',
  presets: DEFAULT_PRESETS,
  rules: DEFAULT_RULES,
  skills: DEFAULT_SKILLS,

  // Sessions
  sessions: [],
  activeSessionId: null,
  isSending: false,
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify() {
  for (const fn of listeners) fn(state);
}

export async function initStore() {
  const saved = await dbGet('state-v1', null);
  if (saved) {
    Object.assign(state, {
      serverUrl: saved.serverUrl ?? '',
      authKey: saved.authKey ?? '',
      workspacePath: saved.workspacePath ?? '',
      theme: saved.theme ?? 'auto',
      activePresetId: saved.activePresetId ?? 'spatial-vr',
      presets: saved.presets?.length ? saved.presets : DEFAULT_PRESETS,
      rules: saved.rules?.length ? saved.rules : DEFAULT_RULES,
      skills: saved.skills?.length ? saved.skills : DEFAULT_SKILLS,
      sessions: saved.sessions ?? [],
      activeSessionId: saved.activeSessionId ?? null,
    });
  }
  if (!state.sessions.length) {
    createSession('新しい会話', false);
  } else if (!state.activeSessionId) {
    state.activeSessionId = state.sessions[0].id;
  }
  notify();
}

export async function persistStore() {
  await dbSet('state-v1', {
    serverUrl: state.serverUrl,
    authKey: state.authKey,
    workspacePath: state.workspacePath,
    theme: state.theme,
    activePresetId: state.activePresetId,
    presets: state.presets,
    rules: state.rules,
    skills: state.skills,
    sessions: state.sessions,
    activeSessionId: state.activeSessionId,
  });
}

export function getActiveSession() {
  return state.sessions.find((s) => s.id === state.activeSessionId) || state.sessions[0];
}

export function getActivePreset() {
  return state.presets.find((p) => p.id === state.activePresetId) || state.presets[0];
}

export function createSession(title = '新しい会話', shouldNotify = true) {
  const id = 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  const session = {
    id,
    title,
    updatedAt: Date.now(),
    messages: [],
  };
  state.sessions.unshift(session);
  state.activeSessionId = id;
  persistStore();
  if (shouldNotify) notify();
  return session;
}

export function selectSession(id) {
  state.activeSessionId = id;
  persistStore();
  notify();
}

export function appendMessage(sessionId, msg) {
  const s = state.sessions.find((x) => x.id === sessionId);
  if (!s) return;
  s.messages.push(msg);
  if (msg.role === 'user' && s.messages.length === 1) {
    s.title = msg.text.trim().slice(0, 28) || '新しい会話';
  }
  s.updatedAt = Date.now();
  persistStore();
  notify();
}

export function updateLastAssistantMessage(sessionId, patch) {
  const s = state.sessions.find((x) => x.id === sessionId);
  if (!s || !s.messages.length) return;
  const last = s.messages[s.messages.length - 1];
  if (last.role !== 'assistant') return;
  Object.assign(last, patch);
  s.updatedAt = Date.now();
  notify();
}
