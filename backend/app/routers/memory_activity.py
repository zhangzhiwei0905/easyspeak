"""Early decisive failure saves do not create final activity history or victory."""
from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.user import User
from app.routers.auth import get_current_user
from app.schemas.memory_activity import MemorySubmission
from app.utils.achievements import AchievementEvent
from app.utils.learning_progress import has_formal_progress
from app.utils.memory_activity import activity_error, apply_submission

router = APIRouter()


@router.post("/checkpoint")
def checkpoint(payload: MemorySubmission, user: User = Depends(get_current_user),
                     db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    try:
        event = AchievementEvent.begin(user, db, now)
        if payload.source == "review":
            for item in payload.items:
                if not has_formal_progress(db, event.user.openid, item.item_type, item.item_id):
                    raise ValueError("review requires formally learned content")
        _, decisions = apply_submission(db, event.user, payload, payload.source, now, checkpoint=True)
        # No LearnSession, QuizRecord, ReviewLog, study day or completion award here.
        event.finish(db, applied=False)
        db.commit()
        return {"memory_results": decisions}
    except Exception as error:
        activity_error(db, error)
