import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Depends, Query
from app.schemas.contact import ContactCreate, ContactUpdate
from app.repositories import contact_repo
from app.api.dependencies import get_current_active_user

router = APIRouter()


@router.get("/dashboard/stats")
async def get_dashboard_stats(current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    stats = await contact_repo.get_dashboard_stats(user_id)
    return stats


@router.get("/starred")
async def list_starred_contacts(
    search: str | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=1000),
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    contacts = await contact_repo.get_starred_contacts(user_id, search, skip, limit)
    total = await contact_repo.count_starred_contacts(user_id, search)
    return {
        "contacts": contacts,
        "total": total,
        "skip": skip,
        "limit": limit
    }


@router.get("")
async def list_contacts(
    search: str | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=1000),
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    contacts = await contact_repo.get_all_contacts(user_id, search, skip, limit)
    total = await contact_repo.count_contacts(user_id, search)
    return {
        "contacts": contacts,
        "total": total,
        "skip": skip,
        "limit": limit
    }


@router.post("")
async def create_contact(
    body: ContactCreate,
    current_user: dict = Depends(get_current_active_user),
):
    """Creates a new contact manually without requiring a scan job."""
    user_id = current_user["id"]
    c = body.contact
    has_identity = any([
        c.person.display_name,
        c.organization.name,
        c.phones,
        c.emails,
        c.websites,
    ])
    if not has_identity:
        raise HTTPException(
            422,
            "Provide at least a name, company, phone number, email address, or website.",
        )

    contact_id = f"contact_{uuid.uuid4().hex}"
    contact_dict = c.model_dump()
    if contact_dict.get("is_starred"):
        contact_dict["starred_at"] = datetime.now(timezone.utc).isoformat()
    saved = await contact_repo.save_contact(user_id, contact_id, contact_dict)
    return saved


@router.get("/{contact_id}")
async def get_single_contact(contact_id: str, current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    contact = await contact_repo.get_contact(user_id, contact_id)
    if not contact:
        raise HTTPException(404, "Contact not found")
    return contact


@router.put("/{contact_id}")
async def update_contact(
    contact_id: str,
    updates: ContactUpdate,
    current_user: dict = Depends(get_current_active_user)
):
    user_id = current_user["id"]
    existing = await contact_repo.get_contact(user_id, contact_id)
    if not existing:
        raise HTTPException(404, "Contact not found")

    updated_doc = await contact_repo.update_contact(user_id, contact_id, updates.model_dump(exclude_unset=True))
    return updated_doc


@router.delete("/{contact_id}")
async def delete_contact(contact_id: str, current_user: dict = Depends(get_current_active_user)):
    user_id = current_user["id"]
    success = await contact_repo.delete_contact(user_id, contact_id)
    if not success:
        raise HTTPException(404, "Contact not found")
    return {"msg": "Deleted successfully"}
