"""Admin APIs for training camp settings, analytics funnel, orders, students and redeem codes."""
from __future__ import annotations

from datetime import timedelta
import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.camp.registry import (
    CAMP_LIST,
    DEFAULT_CAMP_SLUG,
    display_context_zh,
    get_camp,
    get_camp_day,
    has_camp,
)
from app.camp.travel_content import CONTENT_VERSION
from app.database import get_db
from app.models.camp import (
    CampAttempt,
    CampDayProgress,
    CampEnrollment,
    CampOrder,
    CampRedeemCode,
    CampRoleplaySession,
)
from app.models.learning_funnel import LearningFunnelEvent
from app.models.user import User
from app.routers.admin import verify_admin
from app.schemas.camp import (
    AdminCampRedeemGenerateRequest,
    AdminCampSettingsUpdate,
    AdminCampStudentActionRequest,
)
from app.utils.activity import utc_iso
from app.utils.camp import (
    CampActionError,
    camp_today,
    completed_days_count,
    current_day_for,
    generate_camp_codes,
    get_camp_settings,
    parse_tasks_payload,
    progress_map_for,
    refresh_enrollment_expiry,
    save_camp_settings,
)
from app.utils.user_identity import admin_user_identity, mask_openid

router = APIRouter(dependencies=[Depends(verify_admin)])


def _mask_camp_code(code: Optional[str]) -> Optional[str]:
    if not code:
        return None
    if len(code) <= 7:
        return code[:3] + "****"
    return code[:7] + "****"


def _student_identity(user: Optional[User], openid: str) -> dict[str, Any]:
    ident = admin_user_identity(openid, email=user.email if user else None)
    masked_phone = None
    if ident["phone"] and len(ident["phone"]) >= 7:
        p = ident["phone"]
        masked_phone = f"{p[:3]}****{p[-4:]}"
    return {
        "openid": openid,
        "openid_masked": mask_openid(openid),
        "nickname": (user.nickname if user else None) or ident["account_label"],
        "account_label": masked_phone or ident["account_label"],
        "account_type": ident["account_type"],
    }


def _resolve_admin_camp(slug: str) -> dict[str, Any]:
    if not has_camp(slug):
        raise HTTPException(status_code=404, detail="训练营不存在")
    return get_camp(slug)


def _format_settings_response(camp: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    return {
        **cfg,
        "slug": camp["slug"],
        "episode": camp["episode"],
        "icon": camp["icon"],
        "title": camp["title"],
        "short_title": camp["short_title"],
        "level_tag": camp["level_tag"],
        "suggested_price_zh": camp.get("suggested_price_zh"),
        "disclaimer_zh": camp.get("disclaimer_zh"),
        "next_camp_slug": camp.get("next_camp_slug"),
        "content_version": camp.get("content_version", CONTENT_VERSION),
    }


def _funnel_event_camp_slug(metadata_json: Optional[str]) -> str:
    if not metadata_json:
        return DEFAULT_CAMP_SLUG
    try:
        meta = json.loads(metadata_json)
        if isinstance(meta, dict) and isinstance(meta.get("camp"), str) and meta["camp"].strip():
            return meta["camp"].strip()
    except (TypeError, ValueError):
        pass
    return DEFAULT_CAMP_SLUG


@router.get("/camp/catalog")
def admin_camp_catalog(db: Session = Depends(get_db)):
    enrollments_by_slug: dict[str, list[CampEnrollment]] = {}
    for enr in db.query(CampEnrollment).all():
        enrollments_by_slug.setdefault(enr.camp_slug, []).append(enr)

    orders_count: dict[str, int] = {}
    for slug_val, cnt in db.query(CampOrder.camp_slug, func.count(CampOrder.id)).group_by(CampOrder.camp_slug).all():
        orders_count[slug_val] = int(cnt or 0)

    codes_total: dict[str, int] = {}
    codes_used: dict[str, int] = {}
    for slug_val, cnt in db.query(CampRedeemCode.camp_slug, func.count(CampRedeemCode.code)).group_by(CampRedeemCode.camp_slug).all():
        codes_total[slug_val] = int(cnt or 0)
    for slug_val, cnt in (
        db.query(CampRedeemCode.camp_slug, func.count(CampRedeemCode.code))
        .filter(CampRedeemCode.used_by.isnot(None))
        .group_by(CampRedeemCode.camp_slug)
        .all()
    ):
        codes_used[slug_val] = int(cnt or 0)

    items = []
    for camp in CAMP_LIST:
        slug = camp["slug"]
        cfg = get_camp_settings(db, slug)
        enrs = enrollments_by_slug.get(slug, [])
        total_codes = codes_total.get(slug, 0)
        used = codes_used.get(slug, 0)
        items.append({
            "slug": slug,
            "episode": camp["episode"],
            "icon": camp["icon"],
            "title": camp["title"],
            "short_title": camp["short_title"],
            "subtitle": camp["subtitle"],
            "level_tag": camp["level_tag"],
            "suggested_price_zh": camp.get("suggested_price_zh"),
            "disclaimer_zh": camp.get("disclaimer_zh"),
            "next_camp_slug": camp.get("next_camp_slug"),
            "content_version": camp.get("content_version", CONTENT_VERSION),
            "settings": cfg,
            "stats": {
                "students_total": len(enrs),
                "active_students": sum(1 for e in enrs if e.status in ("onboarding", "active")),
                "finished_students": sum(1 for e in enrs if e.status == "finished"),
                "orders_total": orders_count.get(slug, 0),
                "codes_total": total_codes,
                "codes_used": used,
                "codes_unused": max(0, total_codes - used),
            },
        })
    return {"items": items}


@router.get("/camp/settings")
def admin_get_camp_settings(
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    cfg = get_camp_settings(db, camp["slug"])
    return _format_settings_response(camp, cfg)


@router.put("/camp/settings")
def admin_update_camp_settings(
    payload: AdminCampSettingsUpdate,
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    target_slug = (payload.slug or slug or DEFAULT_CAMP_SLUG).strip()
    camp = _resolve_admin_camp(target_slug)
    try:
        cfg = save_camp_settings(
            db,
            slug=camp["slug"],
            enabled=payload.enabled,
            public=payload.public,
            coming_soon=payload.coming_soon,
            release_status=payload.release_status,
            allowlist=payload.allowlist,
            price_cents=payload.price_cents,
            original_price_cents=payload.original_price_cents,
            price_configured=payload.price_configured,
        )
    except CampActionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return _format_settings_response(camp, cfg)


@router.get("/camp/overview")
def admin_camp_overview(
    days: int = Query(30, ge=1, le=90),
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    target_slug = camp["slug"]
    today = camp_today()
    since_date = today - timedelta(days=days - 1)

    funnel_event_keys = (
        ("camp_ad_viewed", "广告曝光"),
        ("camp_ad_clicked", "广告点击"),
        ("camp_landing_viewed", "落地页访问"),
        ("camp_enroll_clicked", "点击领取"),
    )
    event_rows = (
        db.query(LearningFunnelEvent.event, LearningFunnelEvent.openid, LearningFunnelEvent.metadata_json)
        .filter(
            LearningFunnelEvent.event.in_([k for k, _ in funnel_event_keys]),
            LearningFunnelEvent.business_date >= since_date,
        )
        .all()
    )
    users_by_event: dict[str, set[str]] = {k: set() for k, _ in funnel_event_keys}
    for ev_name, oid, meta_raw in event_rows:
        if ev_name in users_by_event and _funnel_event_camp_slug(meta_raw) == target_slug:
            users_by_event[ev_name].add(oid)

    enrollments = (
        db.query(CampEnrollment)
        .filter(CampEnrollment.camp_slug == target_slug)
        .all()
    )
    enrolled_ids = {e.id for e in enrollments}
    all_progress = (
        db.query(CampDayProgress)
        .filter(CampDayProgress.enrollment_id.in_(enrolled_ids))
        .all()
        if enrolled_ids
        else []
    )
    completed_by_day: dict[int, set[int]] = {d: set() for d in range(0, 8)}
    for prog in all_progress:
        if prog.completed_at is not None and prog.day in completed_by_day:
            completed_by_day[prog.day].add(prog.enrollment_id)
    finished_count = sum(1 for e in enrollments if e.status == "finished")
    passed_count = 0
    for e in enrollments:
        if e.final_json:
            try:
                fin = json.loads(e.final_json)
                if fin.get("level") in ("pass", "excellent"):
                    passed_count += 1
            except (TypeError, ValueError):
                pass

    funnel = [
        {"key": key, "label": label, "count": len(users_by_event[key])}
        for key, label in funnel_event_keys
    ]
    funnel.append({"key": "enrolled", "label": "报名成功", "count": len(enrolled_ids)})
    funnel.append({"key": "day0_done", "label": "Day0 开营", "count": len(completed_by_day[0] & enrolled_ids)})
    for d in range(1, 8):
        funnel.append({"key": f"day{d}_done", "label": f"Day{d} 打卡", "count": len(completed_by_day[d] & enrolled_ids)})
    funnel.append({"key": "finished", "label": "结营完课", "count": finished_count})
    funnel.append({"key": "passed", "label": "结营通关", "count": passed_count})

    orders = db.query(CampOrder).filter(CampOrder.camp_slug == target_slug).all()
    by_channel = {"free": 0, "redeem": 0, "admin": 0}
    daily_enroll_map: dict[str, int] = {}
    for order in orders:
        ch = order.channel if order.channel in by_channel else "free"
        by_channel[ch] += 1
        d_str = order.created_at.date().isoformat() if order.created_at else today.isoformat()
        daily_enroll_map[d_str] = daily_enroll_map.get(d_str, 0) + 1

    daily_checkin_map: dict[str, int] = {}
    for prog in all_progress:
        if prog.completed_at is not None and prog.day >= 1:
            d_str = prog.completed_at.date().isoformat()
            daily_checkin_map[d_str] = daily_checkin_map.get(d_str, 0) + 1

    daily = []
    for i in range(days):
        d_str = (since_date + timedelta(days=i)).isoformat()
        daily.append({
            "date": d_str,
            "enrolls": daily_enroll_map.get(d_str, 0),
            "checkins": daily_checkin_map.get(d_str, 0),
        })

    total_codes = db.query(func.count(CampRedeemCode.code)).filter(CampRedeemCode.camp_slug == target_slug).scalar() or 0
    used_codes = (
        db.query(func.count(CampRedeemCode.code))
        .filter(CampRedeemCode.camp_slug == target_slug, CampRedeemCode.used_by.isnot(None))
        .scalar()
        or 0
    )

    return {
        "slug": target_slug,
        "funnel": funnel,
        "by_channel": by_channel,
        "daily": daily,
        "codes": {"total": total_codes, "used": used_codes},
        "totals": {
            "enrolled": len(enrollments),
            "finished": finished_count,
            "passed": passed_count,
            "orders": len(orders),
        },
    }


@router.get("/camp/orders")
def admin_camp_orders(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=200),
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    q = db.query(CampOrder).filter(CampOrder.camp_slug == camp["slug"])
    total = q.count()
    rows = (
        q.order_by(CampOrder.created_at.desc(), CampOrder.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    openids = list({r.openid for r in rows})
    users = {u.openid: u for u in db.query(User).filter(User.openid.in_(openids)).all()} if openids else {}
    return {
        "total": total,
        "page": page,
        "size": size,
        "items": [
            {
                "order_no": r.order_no,
                "user": _student_identity(users.get(r.openid), r.openid),
                "channel": r.channel,
                "amount_cents": r.amount_cents,
                "original_cents": r.original_cents,
                "redeem_code_masked": _mask_camp_code(r.redeem_code),
                "status": r.status,
                "client_platform": r.client_platform,
                "created_at": utc_iso(r.created_at),
            }
            for r in rows
        ],
    }


@router.get("/camp/students")
def admin_camp_students(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=200),
    status: Optional[str] = Query(None),
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    q = db.query(CampEnrollment).filter(CampEnrollment.camp_slug == camp["slug"])
    if status and status in ("onboarding", "active", "finished", "expired"):
        q = q.filter(CampEnrollment.status == status)
    total = q.count()
    rows = (
        q.order_by(CampEnrollment.created_at.desc(), CampEnrollment.id.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    openids = list({r.openid for r in rows})
    users = {u.openid: u for u in db.query(User).filter(User.openid.in_(openids)).all()} if openids else {}
    today = camp_today()

    items = []
    for e in rows:
        pmap = progress_map_for(db, e.id)
        refresh_enrollment_expiry(db, e, today, pmap)
        base_score = None
        if e.baseline_json:
            try:
                base_score = json.loads(e.baseline_json).get("score")
            except (TypeError, ValueError):
                pass
        final_score = None
        final_level = None
        if e.final_json:
            try:
                fin = json.loads(e.final_json)
                final_score = fin.get("total")
                final_level = fin.get("level")
            except (TypeError, ValueError):
                pass
        ident = _student_identity(users.get(e.openid), e.openid)
        items.append({
            **ident,
            "channel": e.channel,
            "enrolled_at": utc_iso(e.created_at),
            "destination": e.destination,
            "destination_zh": display_context_zh(camp, e.destination) if e.destination else None,
            "context_label_zh": camp["context_label_zh"],
            "level": e.level,
            "status": e.status,
            "completed_days": completed_days_count(pmap),
            "current_day": current_day_for(e, pmap, today),
            "unlock_all": e.unlock_all,
            "expires_on": e.expires_on.isoformat() if e.expires_on else None,
            "last_active_at": utc_iso(e.last_active_at),
            "baseline_score": base_score,
            "final_score": final_score,
            "final_level": final_level,
        })

    return {"total": total, "page": page, "size": size, "items": items}


@router.get("/camp/students/{openid}")
def admin_camp_student_detail(
    openid: str,
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    enrollment = (
        db.query(CampEnrollment)
        .filter(CampEnrollment.openid == openid, CampEnrollment.camp_slug == camp["slug"])
        .first()
    )
    if enrollment is None:
        raise HTTPException(status_code=404, detail="学员未报名该训练营")
    user = db.query(User).filter(User.openid == openid).first()
    pmap = progress_map_for(db, enrollment.id)
    today = camp_today()
    refresh_enrollment_expiry(db, enrollment, today, pmap)

    days_progress = []
    for d in range(0, 8):
        prog = pmap.get(d)
        steps = {}
        if prog and prog.steps_json:
            try:
                steps = json.loads(prog.steps_json)
            except (TypeError, ValueError):
                steps = {}
        days_progress.append({
            "day": d,
            "title": get_camp_day(camp["slug"], d, enrollment.destination)["title"],
            "steps": steps,
            "started_at": utc_iso(prog.started_at) if prog else None,
            "completed_at": utc_iso(prog.completed_at) if prog else None,
            "score": prog.score if prog else None,
        })

    attempts = (
        db.query(CampAttempt)
        .filter(CampAttempt.enrollment_id == enrollment.id)
        .order_by(CampAttempt.created_at.desc(), CampAttempt.id.desc())
        .limit(200)
        .all()
    )
    roleplays = (
        db.query(CampRoleplaySession)
        .filter(CampRoleplaySession.enrollment_id == enrollment.id)
        .order_by(CampRoleplaySession.created_at.desc())
        .limit(50)
        .all()
    )
    funnel_events = [
        ev
        for ev in (
            db.query(LearningFunnelEvent)
            .filter(
                LearningFunnelEvent.openid == openid,
                LearningFunnelEvent.event.startswith("camp_"),
            )
            .order_by(LearningFunnelEvent.occurred_at.desc(), LearningFunnelEvent.id.desc())
            .limit(200)
            .all()
        )
        if _funnel_event_camp_slug(ev.metadata_json) == camp["slug"]
    ]

    return {
        "user": _student_identity(user, openid),
        "camp": {
            "slug": camp["slug"],
            "title": camp["title"],
            "context_label_zh": camp["context_label_zh"],
        },
        "enrollment": {
            "id": enrollment.id,
            "status": enrollment.status,
            "channel": enrollment.channel,
            "destination": enrollment.destination,
            "destination_zh": display_context_zh(camp, enrollment.destination) if enrollment.destination else None,
            "depart_window": enrollment.depart_window,
            "level": enrollment.level,
            "start_date": enrollment.start_date.isoformat() if enrollment.start_date else None,
            "expires_on": enrollment.expires_on.isoformat() if enrollment.expires_on else None,
            "makeup_used": enrollment.makeup_used,
            "unlock_all": enrollment.unlock_all,
            "baseline": json.loads(enrollment.baseline_json) if enrollment.baseline_json else None,
            "final": json.loads(enrollment.final_json) if enrollment.final_json else None,
            "finished_at": utc_iso(enrollment.finished_at),
            "last_active_at": utc_iso(enrollment.last_active_at),
            "created_at": utc_iso(enrollment.created_at),
        },
        "days": days_progress,
        "attempts": [
            {
                "id": a.id,
                "day": a.day,
                "step": a.step,
                "item_id": a.item_id,
                "correct": a.correct,
                "score": a.score,
                "hint_level": a.hint_level,
                "skipped": a.skipped,
                "transcript": a.transcript,
                "input_mode": a.input_mode,
                "created_at": utc_iso(a.created_at),
            }
            for a in attempts
        ],
        "roleplays": [
            {
                "id": r.id,
                "day": r.day,
                "status": r.status,
                "turns": json.loads(r.turns_json or "[]"),
                "tasks": parse_tasks_payload(r.tasks_json)[0],
                "complication_fired": r.complication_fired,
                "lifesaver_used": r.lifesaver_used,
                "user_turns": r.user_turns,
                "passed": r.passed,
                "result": json.loads(r.result_json) if r.result_json else None,
                "created_at": utc_iso(r.created_at),
                "ended_at": utc_iso(r.ended_at),
            }
            for r in roleplays
        ],
        "funnel_timeline": [
            {
                "event": ev.event,
                "at": utc_iso(ev.occurred_at),
                "metadata": json.loads(ev.metadata_json) if ev.metadata_json else {},
            }
            for ev in funnel_events
        ],
    }


@router.post("/camp/students/{openid}/actions")
def admin_camp_student_action(
    openid: str,
    payload: AdminCampStudentActionRequest,
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    target_slug = camp["slug"]
    enrollment = (
        db.query(CampEnrollment)
        .filter(CampEnrollment.openid == openid, CampEnrollment.camp_slug == target_slug)
        .first()
    )
    if enrollment is None:
        raise HTTPException(status_code=404, detail="学员未报名该训练营")

    if payload.action == "unlock_all":
        enrollment.unlock_all = True
        db.commit()
        return {"status": "ok", "action": payload.action, "unlock_all": True}

    if payload.action == "lock_normal":
        enrollment.unlock_all = False
        db.commit()
        return {"status": "ok", "action": payload.action, "unlock_all": False}

    if payload.action == "extend_window":
        today = camp_today()
        base_date = enrollment.expires_on or today
        enrollment.expires_on = base_date + timedelta(days=3)
        if enrollment.status == "expired" and enrollment.expires_on >= today:
            enrollment.status = "active"
        db.commit()
        return {
            "status": "ok",
            "action": payload.action,
            "expires_on": enrollment.expires_on.isoformat(),
            "enrollment_status": enrollment.status,
        }

    # reset: remove camp progress/attempts/roleplays/enrollment/orders and restore redeem codes
    orders = (
        db.query(CampOrder)
        .filter(CampOrder.openid == openid, CampOrder.camp_slug == target_slug)
        .all()
    )
    used_codes = [o.redeem_code for o in orders if o.redeem_code]
    if used_codes:
        codes = db.query(CampRedeemCode).filter(CampRedeemCode.code.in_(used_codes)).all()
        for c in codes:
            c.used_by = None
            c.used_at = None

    # Also clear any codes linked by used_by in case order had no code
    extra_codes = (
        db.query(CampRedeemCode)
        .filter(CampRedeemCode.used_by == openid, CampRedeemCode.camp_slug == target_slug)
        .all()
    )
    for c in extra_codes:
        c.used_by = None
        c.used_at = None

    db.query(CampRoleplaySession).filter(CampRoleplaySession.enrollment_id == enrollment.id).delete()
    db.query(CampAttempt).filter(CampAttempt.enrollment_id == enrollment.id).delete()
    db.query(CampDayProgress).filter(CampDayProgress.enrollment_id == enrollment.id).delete()
    db.delete(enrollment)
    db.flush()
    db.query(CampOrder).filter(CampOrder.openid == openid, CampOrder.camp_slug == target_slug).delete()
    db.commit()
    return {"status": "ok", "action": "reset"}


@router.post("/camp/redeem-codes")
def admin_generate_camp_codes(
    payload: AdminCampRedeemGenerateRequest,
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    target_slug = (payload.slug or slug or DEFAULT_CAMP_SLUG).strip()
    camp = _resolve_admin_camp(target_slug)
    codes = generate_camp_codes(
        db,
        count=payload.count,
        slug=camp["slug"],
        batch=payload.batch,
        note=payload.note,
    )
    return {
        "slug": camp["slug"],
        "count": len(codes),
        "codes": [
            {"code": c.code, "batch": c.batch, "note": c.note}
            for c in codes
        ],
    }


@router.get("/camp/redeem-codes")
def admin_list_camp_codes(
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=200),
    status: str = Query("all"),
    slug: str = Query(DEFAULT_CAMP_SLUG),
    db: Session = Depends(get_db),
):
    camp = _resolve_admin_camp(slug)
    q = db.query(CampRedeemCode).filter(CampRedeemCode.camp_slug == camp["slug"])
    if status == "unused":
        q = q.filter(CampRedeemCode.used_by.is_(None))
    elif status == "used":
        q = q.filter(CampRedeemCode.used_by.isnot(None))
    total = q.count()
    rows = (
        q.order_by(CampRedeemCode.created_at.desc(), CampRedeemCode.code.desc())
        .offset((page - 1) * size)
        .limit(size)
        .all()
    )
    return {
        "total": total,
        "page": page,
        "size": size,
        "items": [
            {
                "code_masked": _mask_camp_code(r.code),
                "batch": r.batch,
                "note": r.note,
                "used_by": mask_openid(r.used_by) if r.used_by else None,
                "used_at": utc_iso(r.used_at),
                "created_at": utc_iso(r.created_at),
            }
            for r in rows
        ],
    }
