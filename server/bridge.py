"""
Antigravity Mini — Lightweight Windows PC Bridge Server
Connects the GitHub Pages iPad mini PWA to your local workspace via Google Antigravity Python SDK.

Run:
  set AUTH_KEY=your-secret-passphrase
  set WORKSPACE_DIR=C:\path\to\your\project
  uvicorn bridge:app --host 127.0.0.1 --port 8766
"""

import hmac
import json
import os
import re
from pathlib import Path
from typing import AsyncGenerator, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

AUTH_KEY = os.environ.get("AUTH_KEY", "").strip()
WORKSPACE_DIR = Path(os.environ.get("WORKSPACE_DIR", os.getcwd())).resolve()
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",")
    if o.strip()
]

app = FastAPI(title="Antigravity Mini Bridge", version="1.0.0")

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
    try:
        import google.antigravity  # noqa: F401
        sdk_ready = True
    except ImportError:
        sdk_ready = False
    return {
        "ok": True,
        "engine": "google-antigravity SDK" if sdk_ready else "SDK未インストール",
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

    async def event_stream() -> AsyncGenerator[str, None]:
        try:
            from google.antigravity import Agent, CapabilitiesConfig, LocalAgentConfig
        except ImportError:
            err = json.dumps({
                "error": "google-antigravity SDK が未インストールです。PC側で `pip install google-antigravity` を実行してください。"
            }, ensure_ascii=False)
            yield f"data: {err}\n\n"
            yield "data: [DONE]\n\n"
            return

        skills_dir = ws / ".agents" / "skills"
        skills_paths = [str(skills_dir)] if skills_dir.is_dir() else []

        config = LocalAgentConfig(
            system_instructions=req.system_instructions or "",
            capabilities=CapabilitiesConfig(),
            skills_paths=skills_paths if skills_paths else None,
        )

        try:
            async with Agent(config) as agent:
                response = await agent.chat(req.prompt)
                async for token in response:
                    payload = json.dumps({"token": str(token)}, ensure_ascii=False)
                    yield f"data: {payload}\n\n"
        except Exception as exc:
            err = json.dumps({"error": str(exc)}, ensure_ascii=False)
            yield f"data: {err}\n\n"

        yield "data: [DONE]\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
