"""Database connection and session management."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, DeclarativeBase
from app.config import get_settings

settings = get_settings()

def build_engine_kwargs(database_url: str, debug: bool) -> dict:
    """Build SQLAlchemy engine kwargs with PG lock/idle-tx circuit breakers."""
    kwargs: dict = {
        "echo": debug,
        "pool_pre_ping": True,
    }
    if not database_url.startswith("sqlite"):
        kwargs.update({
            "pool_size": 5,
            "max_overflow": 10,
            "pool_recycle": 300,
            "connect_args": {
                "options": "-c lock_timeout=8000 -c idle_in_transaction_session_timeout=25000",
            },
        })
    return kwargs


engine = create_engine(settings.DATABASE_URL, **build_engine_kwargs(settings.DATABASE_URL, settings.DEBUG))

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
