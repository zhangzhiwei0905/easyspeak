"""Local-only voice smoke server; isolated data, real auth and token proxy."""
import os
from pathlib import Path
import secrets
import sys
import tempfile


def main():
    if not os.environ.get("EASYSPEAK_VOICE_SMOKE_CODE"):
        raise SystemExit("Explicit smoke access code required")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    with tempfile.TemporaryDirectory(prefix="easyspeak-voice-") as temporary:
        os.environ.update({
            "DATABASE_URL": f"sqlite:///{temporary}/voice.sqlite",
            "JWT_SECRET_KEY": secrets.token_urlsafe(48),
            "DEBUG": "false",
            "WEB_ACCESS_CODE": os.environ["EASYSPEAK_VOICE_SMOKE_CODE"],
            "WEB_USER_OPENID": "isolated-voice-smoke",
        })
        import uvicorn
        from fastapi import FastAPI
        import app.models  # noqa: F401
        from app.database import Base, engine
        from app.routers import auth, conversation, favorites

        Base.metadata.create_all(engine)
        application = FastAPI()
        application.include_router(auth.router, prefix="/api/v1/auth")
        application.include_router(conversation.router, prefix="/api/v1/conversation")
        application.include_router(favorites.router, prefix="/api/v1/favorites")

        @application.get("/api/v1/health")
        def health():
            return {"status": "ok", "isolated_voice_smoke": True}

        # No production lifespan, autofill loop, SMS or learning writes.
        uvicorn.run(application, host="127.0.0.1", port=8000,
                    log_level="error", access_log=False)


if __name__ == "__main__":
    main()
