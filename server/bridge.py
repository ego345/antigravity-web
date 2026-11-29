"""
Antigravity Mini — Lightweight Windows PC Bridge Server (Antigravity CLI / Gemini 4 Neon)
Connects the GitHub Pages iPad mini PWA to your local Antigravity CLI (`agy`) using your
Google Antigravity account (NO Gemini API key required, NO local models required).

Run:
  $env:AUTH_KEY="your-secret-passphrase"
  $env:WORKSPACE_DIR="C:\\path\\to\\your\\project"
  python -m uvicorn bridge:app --host 127.0.0.1 --port 8766
"""

import asyncio
import hmac
import json
import os
import re
import shutil
from pathlib import Path
from typing import AsyncGenerator, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

AUTH_KEY = os.environ.get("AUTH_KEY", "").strip()
WORKSPACE_DIR = Path(os.environ.get("WORKSPACE_DIR", os.getcwd())).resolve()
DEFAULT_MODEL = os.environ.get("DEFAULT_MODEL", "gemini-4-neon-medium").strip()
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",")
    if o.strip()
]

# Maps iPad PWA session_id -> Antigravity conversation_id for multi-turn continuity
SESSION_CONVERSATIONS: Dict[str, str] = {}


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


AGY_BIN = find_agy_binary()

app = FastAPI(title="Antigravity Mini Bridge", version="1.1.0")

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


class ChatRequest(BaseModel):
    session_id: str
    prompt: str
    model: Optional[str] = None
    preset: Optional[str] = None
    system_instructions: Optional[str] = None
    skills: Optional[List[str]] = None
    workspace: Optional[str] = None


class RulePayload(BaseModel):
    id: str
    name: str
    enabled: bool = True
    content: str


def _safe_filename(name: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", name).strip("-").lower()
    return (slug or "custom-rule") + ".md"


def _resolve_workspace(override: Optional[str]) -> Path:
    if override:
        p = Path(override).expanduser().resolve()
        if p.exists() and p.is_dir():
            return p
    return WORKSPACE_DIR


@app.get("/api/health", dependencies=[Depends(verify_auth)])
async def health():
    agy = find_agy_binary()
    return {
        "ok": True,
        "engine": f"Gemini 4 Neon ({DEFAULT_MODEL})" if agy else "agy CLI未検出",
        "model": DEFAULT_MODEL,
        "workspace": str(WORKSPACE_DIR),
    }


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
    target = (rules_dir / _safe_filename(payload.name)).resolve()
    if rules_dir.resolve() not in target.parents:
        raise HTTPException(status_code=400, detail="Invalid rule path")
    target.write_text(payload.content, encoding="utf-8", newline="\n")
    return {"ok": True, "path": str(target)}


@app.post("/api/chat", dependencies=[Depends(verify_auth)])
async def chat(req: ChatRequest):
    ws = _resolve_workspace(req.workspace)
    agy = find_agy_binary()
    model = (req.model or DEFAULT_MODEL).strip()

    async def event_stream() -> AsyncGenerator[str, None]:
        if not agy:
            err = json.dumps({
                "error": "Antigravity CLI (agy.exe) が見つかりません。"
            }, ensure_ascii=False)
            yield f"data: {err}\n\n"
            yield "data: [DONE]\n\n"
            return

        conv_id = SESSION_CONVERSATIONS.get(req.session_id)

        # Inject active iPad preset/rules context on the first turn of a session
        prompt_text = req.prompt
        if not conv_id and req.system_instructions and req.system_instructions.strip():
            prompt_text = (
                f"[iPad Custom Instructions]\n{req.system_instructions.strip()}\n\n"
                f"[User Request]\n{req.prompt}"
            )

        cmd = [
            agy,
            "-p",
            prompt_text,
            "--model",
            model,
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
            if evt_type == "step_update":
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
