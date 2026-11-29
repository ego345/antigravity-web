"""
Antigravity Mini — Windows PC Bridge Server v3 (Antigravity CLI / Bidirectional PC Sync / Uploads)
Connects the GitHub Pages iPad mini PWA to your PC's Antigravity conversations & `agy.exe`
using your Google Antigravity account (NO Gemini API key, NO local models).
"""

import asyncio
import base64
import hmac
import json
import os
import re
import shutil
import time
from datetime import datetime
from pathlib import Path
from typing import AsyncGenerator, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

AUTH_KEY = os.environ.get("AUTH_KEY", "").strip()
WORKSPACE_DIR = Path(os.environ.get("WORKSPACE_DIR", os.getcwd())).resolve()
DEFAULT_MODEL = os.environ.get("DEFAULT_MODEL", "gemini-4-neon-medium").strip()
BRAIN_DIR = Path(
    os.environ.get(
        "ANTIGRAVITY_BRAIN_DIR",
        str(Path.home() / ".gemini" / "antigravity" / "brain"),
    )
).resolve()

ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",")
    if o.strip()
]

SESSION_CONVERSATIONS: Dict[str, str] = {}

MODEL_CATALOG = [
    {"id": "gemini-4-neon", "label": "Gemini 4 Neon", "efforts": ["low", "medium", "high", "xhigh"]},
    {"id": "gemini-4-carbon", "label": "Gemini 4 Carbon", "efforts": ["low", "medium", "high"]},
    {"id": "gemini-4-argon", "label": "Gemini 4 Argon", "efforts": ["low", "medium", "high"]},
    {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen", "efforts": ["low", "medium", "high", "xhigh"]},
    {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash", "efforts": ["low", "medium", "high"]},
    {"id": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "efforts": ["low", "medium", "high"]},
    {"id": "claude-opus-5-5", "label": "Claude Opus 5.5", "efforts": ["low", "medium", "high"]},
]


def find_agy_binary() -> Optional[str]:
    env_bin = os.environ.get("AGY_BIN", "").strip()
    if env_bin and Path(env_bin).exists():
        return env_bin
    in_path = shutil.which("agy")
    if in_path:
        return in_path
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        candidate = Path(local_app) / "agy" / "bin" / "agy.exe"
        if candidate.exists():
            return str(candidate)
    return None


def resolve_model_slug(model: Optional[str], effort: Optional[str]) -> str:
    m = (model or DEFAULT_MODEL).strip()
    e = (effort or "").strip().lower()
    if not e:
        return m
    base = re.sub(r"-(low|medium|high|xhigh)$", "", m)
    for item in MODEL_CATALOG:
        if item["id"] == base:
            chosen = e if e in item["efforts"] else ("medium" if "medium" in item["efforts"] else item["efforts"][0])
            return f"{base}-{chosen}"
    return m


app = FastAPI(title="Antigravity Mini Bridge", version="3.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Auth-Key"],
)


def verify_auth(x_auth_key: Optional[str] = Header(default=None)):
    if not AUTH_KEY:
        return
    if not x_auth_key or not hmac.compare_digest(x_auth_key, AUTH_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing X-Auth-Key")


class AttachmentPayload(BaseModel):
    name: str
    mime: str = "application/octet-stream"
    data_base64: str


class ChatRequest(BaseModel):
    session_id: str
    conversation_id: Optional[str] = None
    prompt: str
    model: Optional[str] = None
    effort: Optional[str] = None
    preset: Optional[str] = None
    system_instructions: Optional[str] = None
    skills: Optional[List[str]] = None
    workspace: Optional[str] = None
    attachments: Optional[List[AttachmentPayload]] = None


class RulePayload(BaseModel):
    id: str
    name: str
    enabled: bool = True
    content: str


def _safe_filename(name: str, default_ext: str = "") -> str:
    p = Path(name or "file")
    stem = re.sub(r"[^a-zA-Z0-9._-]+", "_", p.stem).strip("._-") or "file"
    ext = re.sub(r"[^a-zA-Z0-9.]+", "", p.suffix)[:12] or default_ext
    return f"{stem[:64]}{ext}"


def _resolve_workspace(override: Optional[str]) -> Path:
    if override:
        p = Path(override).expanduser().resolve()
        if p.exists() and p.is_dir():
            return p
    return WORKSPACE_DIR


def _save_attachments(ws: Path, attachments: Optional[List[AttachmentPayload]]) -> List[Path]:
    if not attachments:
        return []
    upload_dir = (ws / ".agmini-uploads").resolve()
    upload_dir.mkdir(parents=True, exist_ok=True)
    saved: List[Path] = []
    ts = int(time.time())
    for idx, att in enumerate(attachments[:8]):
        raw_b64 = att.data_base64 or ""
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",", 1)[1]
        try:
            data = base64.b64decode(raw_b64)
        except Exception:
            continue
        # Cap individual file at 15 MB
        if len(data) > 15 * 1024 * 1024:
            continue
        fname = f"{ts}_{idx}_{_safe_filename(att.name)}"
        target = (upload_dir / fname).resolve()
        if upload_dir not in target.parents:
            continue
        target.write_bytes(data)
        saved.append(target)
    return saved


def _extract_user_request(raw: str) -> str:
    if not raw:
        return ""
    m = re.search(r"<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>", raw)
    if m:
        return m.group(1).strip()
    cleaned = re.sub(r"<ADDITIONAL_METADATA>[\s\S]*?</ADDITIONAL_METADATA>", "", raw)
    cleaned = re.sub(r"<USER_SETTINGS_CHANGE>[\s\S]*?</USER_SETTINGS_CHANGE>", "", cleaned)
    return cleaned.strip()


def _parse_iso_ms(iso_str: Optional[str], fallback_mtime: float) -> int:
    if iso_str:
        try:
            dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
            return int(dt.timestamp() * 1000)
        except ValueError:
            pass
    return int(fallback_mtime * 1000)


def _find_transcript_file(conv_dir: Path) -> Optional[Path]:
    logs = conv_dir / ".system_generated" / "logs"
    full = logs / "transcript_full.jsonl"
    if full.is_file():
        return full
    compact = logs / "transcript.jsonl"
    if compact.is_file():
        return compact
    return None


def _summarize_conversation(conv_dir: Path) -> Optional[dict]:
    tf = _find_transcript_file(conv_dir)
    if not tf:
        return None
    stat = tf.stat()
    title = conv_dir.name[:8]
    msg_count = 0
    try:
        with tf.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                t = obj.get("type")
                if t == "USER_INPUT" and obj.get("source") == "USER_EXPLICIT":
                    txt = _extract_user_request(obj.get("content", ""))
                    if txt:
                        if msg_count == 0:
                            first_line = txt.splitlines()[0].strip()
                            title = first_line[:38] + ("…" if len(first_line) > 38 else "")
                        msg_count += 1
                elif t == "PLANNER_RESPONSE" and (obj.get("content") or "").strip():
                    msg_count += 1
    except OSError:
        return None

    if msg_count == 0:
        return None

    return {
        "id": conv_dir.name,
        "conversation_id": conv_dir.name,
        "title": title,
        "updatedAt": int(stat.st_mtime * 1000),
        "messageCount": msg_count,
        "source": "pc",
    }


def _read_conversation_messages(conv_dir: Path) -> List[dict]:
    tf = _find_transcript_file(conv_dir)
    if not tf:
        return []
    mtime = tf.stat().st_mtime
    messages: List[dict] = []
    with tf.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            t = obj.get("type")
            ts = _parse_iso_ms(obj.get("created_at"), mtime)
            if t == "USER_INPUT" and obj.get("source") == "USER_EXPLICIT":
                txt = _extract_user_request(obj.get("content", ""))
                if txt:
                    messages.append({"role": "user", "text": txt, "ts": ts})
            elif t == "PLANNER_RESPONSE":
                content = (obj.get("content") or "").strip()
                if content:
                    usage = None
                    if obj.get("output_tokens") is not None or obj.get("input_tokens") is not None:
                        usage = {
                            "input_tokens": obj.get("input_tokens", 0),
                            "output_tokens": obj.get("output_tokens", 0),
                        }
                    messages.append({
                        "role": "assistant",
                        "text": content,
                        "thought": (obj.get("thinking") or "").strip(),
                        "model": obj.get("model") or "",
                        "usage": usage,
                        "ts": ts,
                    })
    return messages


@app.get("/api/health", dependencies=[Depends(verify_auth)])
async def health():
    agy = find_agy_binary()
    return {
        "ok": True,
        "engine": f"Gemini 4 Neon ({DEFAULT_MODEL})" if agy else "agy CLI未検出",
        "model": DEFAULT_MODEL,
        "workspace": str(WORKSPACE_DIR),
        "syncReady": BRAIN_DIR.is_dir(),
    }


@app.get("/api/models", dependencies=[Depends(verify_auth)])
async def get_models():
    return {"default": DEFAULT_MODEL, "models": MODEL_CATALOG}


@app.get("/api/conversations", dependencies=[Depends(verify_auth)])
async def list_conversations(limit: int = 30):
    if not BRAIN_DIR.is_dir():
        return {"conversations": []}
    items = []
    for entry in BRAIN_DIR.iterdir():
        if not entry.is_dir():
            continue
        if not re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", entry.name):
            continue
        summary = _summarize_conversation(entry)
        if summary:
            items.append(summary)
    items.sort(key=lambda x: x["updatedAt"], reverse=True)
    return {"conversations": items[: max(1, min(limit, 50))]}


@app.get("/api/conversations/{conv_id}", dependencies=[Depends(verify_auth)])
async def get_conversation(conv_id: str):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", conv_id):
        raise HTTPException(status_code=400, detail="Invalid conversation ID")
    target = (BRAIN_DIR / conv_id).resolve()
    if BRAIN_DIR not in target.parents or not target.is_dir():
        raise HTTPException(status_code=404, detail="Conversation not found")
    msgs = _read_conversation_messages(target)
    title = conv_id[:8]
    for m in msgs:
        if m["role"] == "user" and m["text"]:
            first = m["text"].splitlines()[0].strip()
            title = first[:38] + ("…" if len(first) > 38 else "")
            break
    return {"id": conv_id, "title": title, "messages": msgs}


@app.get("/api/config", dependencies=[Depends(verify_auth)])
async def get_config():
    rules = []
    rules_dir = WORKSPACE_DIR / ".agents" / "rules"
    if rules_dir.is_dir():
        for md in sorted(rules_dir.glob("*.md")):
            rules.append({
                "id": f"rule-{md.stem}",
                "name": md.stem,
                "enabled": True,
                "content": md.read_text(encoding="utf-8", errors="replace"),
            })

    skills = []
    skills_dir = WORKSPACE_DIR / ".agents" / "skills"
    if skills_dir.is_dir():
        for skill_md in sorted(skills_dir.glob("*/SKILL.md")):
            skills.append({
                "id": f"skill-{skill_md.parent.name}",
                "name": skill_md.parent.name,
                "enabled": True,
                "desc": str(skill_md.relative_to(WORKSPACE_DIR)),
            })

    return {"workspace": str(WORKSPACE_DIR), "rules": rules, "skills": skills}


@app.post("/api/config/rule", dependencies=[Depends(verify_auth)])
async def save_rule(payload: RulePayload):
    rules_dir = WORKSPACE_DIR / ".agents" / "rules"
    rules_dir.mkdir(parents=True, exist_ok=True)
    target = (rules_dir / _safe_filename(payload.name, ".md")).resolve()
    if rules_dir.resolve() not in target.parents:
        raise HTTPException(status_code=400, detail="Invalid rule path")
    target.write_text(payload.content, encoding="utf-8", newline="\n")
    return {"ok": True, "path": str(target)}


@app.post("/api/chat", dependencies=[Depends(verify_auth)])
async def chat(req: ChatRequest):
    ws = _resolve_workspace(req.workspace)
    agy = find_agy_binary()
    model_slug = resolve_model_slug(req.model, req.effort)
    saved_files = _save_attachments(ws, req.attachments)

    async def event_stream() -> AsyncGenerator[str, None]:
        if not agy:
            err = json.dumps({
                "error": "Antigravity CLI (agy.exe) が見つかりません。"
            }, ensure_ascii=False)
            yield f"data: {err}\n\n"
            yield "data: [DONE]\n\n"
            return

        conv_id = req.conversation_id or SESSION_CONVERSATIONS.get(req.session_id)

        parts: List[str] = []
        if not conv_id and req.system_instructions and req.system_instructions.strip():
            parts.append(f"[iPad Custom Instructions]\n{req.system_instructions.strip()}")
        if saved_files:
            file_lines = "\n".join(f"- {p}" for p in saved_files)
            parts.append(f"[Attached Files Saved on PC — inspect with read_file if relevant]\n{file_lines}")
        parts.append(req.prompt)
        prompt_text = "\n\n".join(parts)

        cmd = [
            agy,
            "-p",
            prompt_text,
            "--model",
            model_slug,
            "--output-format",
            "stream-json",
            "--sandbox",
        ]
        if conv_id:
            cmd.extend(["--conversation", conv_id])

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(ws),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except Exception as exc:
            err = json.dumps({"error": f"agy 起動失敗: {exc}"}, ensure_ascii=False)
            yield f"data: {err}\n\n"
            yield "data: [DONE]\n\n"
            return

        sent_any_token = False

        assert proc.stdout is not None
        while True:
            raw_line = await proc.stdout.readline()
            if not raw_line:
                break
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            try:
                evt = json.loads(line)
            except json.JSONDecodeError:
                continue

            evt_type = evt.get("event")
            if evt_type == "init":
                cid = evt.get("conversation_id")
                if cid:
                    SESSION_CONVERSATIONS[req.session_id] = cid
                    yield f"data: {json.dumps({'conversation_id': cid, 'model': model_slug}, ensure_ascii=False)}\n\n"

            elif evt_type == "step_update":
                su = evt.get("step_update") or {}
                cid = su.get("conversation_id")
                if cid:
                    SESSION_CONVERSATIONS[req.session_id] = cid

                thought_delta = su.get("thought_delta") or su.get("thinking_delta")
                if thought_delta:
                    yield f"data: {json.dumps({'thought': thought_delta}, ensure_ascii=False)}\n\n"

                text_delta = su.get("text_delta")
                if text_delta:
                    sent_any_token = True
                    yield f"data: {json.dumps({'token': text_delta}, ensure_ascii=False)}\n\n"

            elif evt_type == "result":
                res = evt.get("result") or {}
                cid = res.get("conversation_id")
                if cid:
                    SESSION_CONVERSATIONS[req.session_id] = cid
                if not sent_any_token and res.get("response"):
                    sent_any_token = True
                    yield f"data: {json.dumps({'token': res['response']}, ensure_ascii=False)}\n\n"
                meta = {"conversation_id": cid, "model": model_slug}
                if res.get("usage"):
                    meta["usage"] = res["usage"]
                yield f"data: {json.dumps(meta, ensure_ascii=False)}\n\n"
                if res.get("status") and res.get("status") != "SUCCESS":
                    err_msg = res.get("error") or f"Status: {res.get('status')}"
                    yield f"data: {json.dumps({'error': err_msg}, ensure_ascii=False)}\n\n"

        await proc.wait()

        if proc.returncode != 0 and not sent_any_token:
            stderr_bytes = await proc.stderr.read() if proc.stderr else b""
            stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
            yield f"data: {json.dumps({'error': stderr_text or f'agy exited with code {proc.returncode}'}, ensure_ascii=False)}\n\n"

        yield "data: [DONE]\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
