// Central reactive store v2
import { dbGet, dbSet } from './db.js';

export const APP_VERSION = 'v3';

export const DEFAULT_MODELS = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', efforts: ['low', 'medium', 'high'] },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', efforts: ['low', 'medium', 'high'] },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] },
];

const DEFAULT_PRESETS = [
  {
    id: 'spatial-vr',
    name: 'Spatial VR',
    desc: 'Unity・空間設計・リアルタイム3D開発向け',
    model: 'gemini-4-neon',
    effort: 'medium',
    systemPrompt: '空間設計とUnityリアルタイム3Dの視点で、結論→理由→次の一手の順に簡潔に回答する。',
  },
  {
    id: 'strict-review',
    name: 'Strict Review',
    desc: 'アーキテクチャ・設計の厳格レビュー',
    model: 'gemini-4-neon',
    effort: 'high',
    systemPrompt: '厳格なレビュアーとして懸念点・エッジケース・代案をはっきり指摘する。',
  },
  {
    id: 'minimal-think',
    name: 'Minimal Think',
    desc: '哲学・芸術・構想の壁打ちモード',
    model: 'gemini-4-neon',
    effort: 'medium',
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
  // Connection settings (stored locally on iPad only)
  serverUrl: '',
  authKey: '',
  workspacePath: '',
  remoteControlUrl: '',
  connState: 'demo', // 'demo' | 'online' | 'error'
  connInfo: 'デモモード · 未接続',

  // Model & Usage (Effort)
  activeModel: 'gemini-4-neon',
  activeEffort: 'medium',
  modelCatalog: DEFAULT_MODELS,

  // Appearance & Typography
  theme: 'auto', // 'auto' | 'light' | 'dark'
  fontSize: 15.5,
  lineHeight: 1.68,
  horizontalPadding: 20,

  // Customizations
  activePresetId: 'spatial-vr',
  presets: DEFAULT_PRESETS,
  rules: DEFAULT_RULES,
  skills: DEFAULT_SKILLS,

  // Sessions (local + PC-synced)
  sessions: [],
  activeSessionId: null,
  sessionFilter: 'all', // 'all' | 'pc' | 'local'
  pendingAttachments: [],
  editingMsgIndex: null,
  isSending: false,
  isSyncing: false,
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
      remoteControlUrl: saved.remoteControlUrl ?? '',
      activeModel: saved.activeModel ?? 'gemini-4-neon',
      activeEffort: saved.activeEffort ?? 'medium',
      theme: saved.theme ?? 'auto',
      fontSize: saved.fontSize ?? 15.5,
      lineHeight: saved.lineHeight ?? 1.68,
      horizontalPadding: saved.horizontalPadding ?? 20,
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
    remoteControlUrl: state.remoteControlUrl,
    activeModel: state.activeModel,
    activeEffort: state.activeEffort,
    theme: state.theme,
    fontSize: state.fontSize,
    lineHeight: state.lineHeight,
    horizontalPadding: state.horizontalPadding,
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

export function getActiveModelMeta() {
  return state.modelCatalog.find((m) => m.id === state.activeModel) || state.modelCatalog[0];
}

export function applyPresetSelection(presetId) {
  state.activePresetId = presetId;
  const preset = getActivePreset();
  if (preset) {
    if (preset.model) state.activeModel = preset.model;
    if (preset.effort) state.activeEffort = preset.effort;
  }
  persistStore();
  notify();
}

export function createSession(title = '新しい会話', shouldNotify = true) {
  const id = 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  const session = {
    id,
    conversationId: null,
    source: 'local',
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

export function mergePcConversations(pcList) {
  if (!Array.isArray(pcList)) return;
  const byConvId = new Map();
  for (const s of state.sessions) {
    if (s.conversationId) byConvId.set(s.conversationId, s);
  }
  for (const item of pcList) {
    const existing = byConvId.get(item.id);
    if (existing) {
      existing.title = item.title || existing.title;
      existing.updatedAt = Math.max(existing.updatedAt || 0, item.updatedAt || 0);
      existing.source = 'pc';
      existing.remoteMessageCount = item.messageCount;
    } else {
      state.sessions.push({
        id: 'pc-' + item.id,
        conversationId: item.id,
        source: 'pc',
        title: item.title || item.id.slice(0, 8),
        updatedAt: item.updatedAt || Date.now(),
        remoteMessageCount: item.messageCount || 0,
        messages: [],
        loaded: false,
      });
    }
  }
  state.sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  persistStore();
  notify();
}

export function appendMessage(sessionId, msg) {
  const s = state.sessions.find((x) => x.id === sessionId);
  if (!s) return;
  s.messages.push(msg);
  if (msg.role === 'user' && s.messages.length === 1) {
    s.title = msg.text.trim().slice(0, 32) || '新しい会話';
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
