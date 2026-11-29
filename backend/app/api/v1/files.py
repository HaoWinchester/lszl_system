"""图谱文件管理路由。所有操作按当前登录用户 owner 隔离。"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel, Field, StrictStr, field_validator

from app.core.import_guard import import_submission_guard, file_import_submission_guard
from app.core.auth import CurrentUser, require_role
from app.models.user import User
from app.db.session import get_db
from app.schemas.graph_fragment import FragmentPasteInput
from app.services import file_service, graph_fragment_service as graph_fragments

router = APIRouter(prefix="/files", tags=["files"])
DB = Annotated[AsyncSession, Depends(get_db)]
GraphWriter = Annotated[User, Depends(require_role("admin", "teacher", "student"))]


def _nf() -> HTTPException:
    return HTTPException(status_code=404, detail="文件不存在")


# ---------- 列表 / 创建 ----------
@router.get("")
async def list_files(
    db: DB,
    user: CurrentUser,
    folder_id: str | None = Query(None),
    status: str = Query("active"),
    query: str | None = Query(None),
    sort: str = Query("updated"),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
):
    files, total = await file_service.list_files(
        db, user.username, folder_id=folder_id, status=status, query=query, sort=sort, page=page, page_size=page_size
    )
    return {"files": files, "total": total, "page": page, "page_size": page_size}


@router.post("", dependencies=[Depends(file_import_submission_guard)])
async def create_file(body: dict, db: DB, user: GraphWriter):
    if body.get("source") == "builtin-template":
        raise HTTPException(status_code=422, detail={"code": "RESERVED_FILE_SOURCE"})
    try:
        f = await file_service.create_file(
            db,
            user.username,
            name=body.get("name", "新图谱"),
            graph_data=body.get("graphData"),
            folder_id=body.get("folderId"),
            source=body.get("source", "created"),
            source_file_id=body.get("sourceFileId"),
        )
    except file_service.GraphStrokesInvalid as exc:
        raise HTTPException(status_code=422, detail={
            "code": "GRAPH_STROKES_INVALID",
            "message": str(exc),
        }) from exc
    except file_service.GraphTablesInvalid as exc:
        raise HTTPException(status_code=422, detail={
            "code": "GRAPH_TABLES_INVALID",
            "message": str(exc),
        })
    if not f:
        raise HTTPException(status_code=404, detail="目标文件夹不存在")
    return {"file": file_service.file_meta(f)}


# ---------- 固定路径（须在 {id} 之前）----------
class FileOrderInput(BaseModel):
    fileIds: list[StrictStr] = Field(min_length=1)

    @field_validator("fileIds")
    @classmethod
    def unique_file_ids(cls, values: list[str]) -> list[str]:
        if any(not value or len(value) > 64 for value in values) or len(set(values)) != len(values):
            raise ValueError("文件 ID 必须有效且不重复")
        return values


@router.put("/order")
async def reorder_files(body: FileOrderInput, db: DB, user: GraphWriter):
    ids = await file_service.reorder_files(db, user.username, body.fileIds)
    if ids is None:
        raise _nf()
    return {"fileIds": ids}


@router.get("/current")
async def get_current(db: DB, user: CurrentUser):
    return {"fileId": await file_service.get_current(db, user.username)}


@router.put("/current")
async def set_current(body: dict, db: DB, user: CurrentUser):
    # Opening position is a personal browsing preference; viewers may switch files.
    if not await file_service.set_current(db, user.username, body.get("fileId")):
        raise _nf()
    return {"ok": True}


@router.get("/stats")
async def stats(db: DB, user: CurrentUser):
    return await file_service.storage_stats(db, user.username)


@router.post("/import-legacy", dependencies=[Depends(import_submission_guard)])
async def import_legacy(body: dict, db: DB, user: GraphWriter):
    try:
        return await file_service.import_legacy(db, user.username, body)
    except file_service.GraphStrokesInvalid as exc:
        raise HTTPException(status_code=422, detail={
            "code": "GRAPH_STROKES_INVALID",
            "message": str(exc),
        }) from exc


@router.post("/trash/empty")
async def empty_trash(db: DB, user: GraphWriter):
    return await file_service.empty_trash(db, user.username)


@router.get("/folders")
async def list_folders(db: DB, user: CurrentUser, status: str = Query("active")):
    return {"folders": [file_service.folder_to_dict(f) for f in await file_service.list_folders(db, user.username, status)]}


@router.post("/folders")
async def create_folder(body: dict, db: DB, user: GraphWriter):
    f = await file_service.create_folder(db, user.username, body.get("name", "新建文件夹"), body.get("parentId"))
    if not f:
        raise HTTPException(status_code=404, detail="目标文件夹不存在")
    return {"folder": file_service.folder_to_dict(f)}


@router.patch("/folders/{folder_id}")
async def patch_folder(folder_id: str, body: dict, db: DB, user: GraphWriter):
    if "name" in body:
        f = await file_service.rename_folder(db, user.username, folder_id, body["name"])
    elif "parentId" in body:
        f = await file_service.move_folder(db, user.username, folder_id, body.get("parentId"))
    else:
        raise HTTPException(status_code=400, detail="未指定操作（name 或 parentId）")
    if not f:
        raise _nf()
    return {"folder": file_service.folder_to_dict(f)}


@router.delete("/folders/{folder_id}")
async def delete_folder(folder_id: str, db: DB, user: GraphWriter):
    ok = await file_service.delete_folder(db, user.username, folder_id)
    if not ok:
        raise _nf()
    return {"ok": True}


@router.post("/folders/{folder_id}/restore")
async def restore_folder(folder_id: str, db: DB, user: GraphWriter):
    folder = await file_service.restore_folder(db, user.username, folder_id)
    if folder is None:
        raise _nf()
    return {"folder": file_service.folder_to_dict(folder)}


@router.delete("/folders/{folder_id}/permanent")
async def delete_folder_permanent(folder_id: str, db: DB, user: GraphWriter):
    try:
        deleted = await file_service.delete_folder_permanent(db, user.username, folder_id)
    except file_service.FolderNotEmpty as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not deleted:
        raise _nf()
    return {"ok": True}


@router.get("/tags")
async def list_tags(db: DB, user: CurrentUser):
    return {"tags": [file_service.tag_to_dict(t) for t in await file_service.list_tags(db, user.username)]}


@router.post("/tags")
async def create_tag(body: dict, db: DB, user: GraphWriter):
    t = await file_service.create_tag(db, user.username, body.get("name", "标签"), body.get("color", "#64748b"))
    return {"tag": file_service.tag_to_dict(t)}


@router.patch("/tags/{tag_id}")
async def update_tag(tag_id: str, body: dict, db: DB, user: GraphWriter):
    t = await file_service.update_tag(db, user.username, tag_id, body)
    if not t:
        raise _nf()
    return {"tag": file_service.tag_to_dict(t)}


@router.delete("/tags/{tag_id}")
async def delete_tag(tag_id: str, db: DB, user: GraphWriter):
    if not await file_service.delete_tag(db, user.username, tag_id):
        raise _nf()
    return {"ok": True}


@router.put("/{file_id}/tag")
async def set_file_tag(file_id: str, body: dict, db: DB, user: GraphWriter):
    ok = await file_service.set_file_tag(db, user.username, file_id, body.get("tagId"))
    if not ok:
        raise _nf()
    return {"ok": True}


# ---------- 单文件 ----------
@router.get("/{file_id}")
async def open_file(file_id: str, db: DB, user: CurrentUser):
    r = await file_service.open_file(db, user.username, file_id)
    if not r:
        raise _nf()
    return r


@router.put("/{file_id}")
async def save_file(file_id: str, body: dict, db: DB, user: GraphWriter):
    try:
        f = await file_service.save_file(
            db,
            user.username,
            file_id,
            body.get("graphData", {}),
            body.get("learningState"),
            body.get("expectedRevision"),
        )
    except file_service.GraphStrokesInvalid as exc:
        raise HTTPException(status_code=422, detail={
            "code": "GRAPH_STROKES_INVALID",
            "message": str(exc),
        }) from exc
    except file_service.GraphTablesInvalid as exc:
        raise HTTPException(status_code=422, detail={
            "code": "GRAPH_TABLES_INVALID",
            "message": str(exc),
        })
    except file_service.FileRevisionConflict as exc:
        raise HTTPException(status_code=409, detail={
            "code": "FILE_REVISION_CONFLICT",
            "message": str(exc),
            "currentRevision": exc.current_revision,
        }) from exc
    if not f:
        raise _nf()
    return {"file": file_service.file_meta(f)}


@router.patch("/{file_id}")
async def patch_file(file_id: str, body: dict, db: DB, user: GraphWriter):
    if "name" in body:
        f = await file_service.rename_file(db, user.username, file_id, body["name"])
    elif "folderId" in body:
        f = await file_service.move_file(db, user.username, file_id, body.get("folderId"))
    elif "favorite" in body:
        f = await file_service.set_file_favorite(
            db, user.username, file_id, body.get("favorite") is True
        )
    else:
        raise HTTPException(status_code=400, detail="未指定操作（name、folderId 或 favorite）")
    if not f:
        raise _nf()
    return {"file": file_service.file_meta(f)}


@router.delete("/{file_id}")
async def trash_file(file_id: str, db: DB, user: GraphWriter):
    if not await file_service.trash_file(db, user.username, file_id):
        raise _nf()
    return {"ok": True}


@router.post("/{file_id}/restore")
async def restore_file(file_id: str, db: DB, user: GraphWriter):
    f = await file_service.restore_file(db, user.username, file_id)
    if not f:
        raise _nf()
    return {"file": file_service.file_meta(f)}


@router.delete("/{file_id}/permanent")
async def delete_permanent(file_id: str, db: DB, user: GraphWriter):
    if not await file_service.delete_permanent(db, user.username, file_id):
        raise _nf()
    return {"ok": True}


@router.post("/{file_id}/duplicate")
async def duplicate_file(file_id: str, body: dict, db: DB, user: GraphWriter):
    f = await file_service.duplicate_file(db, user.username, file_id, body.get("name"))
    if not f:
        raise _nf()
    return {"file": file_service.file_meta(f)}


@router.post("/{file_id}/fragments", dependencies=[Depends(import_submission_guard)])
async def paste_fragment(file_id: str, body: FragmentPasteInput, db: DB, user: GraphWriter):
    """受控跨文件片段粘贴：服务端读取来源绑定并原子合并，客户端授权字段一律忽略。"""
    return await graph_fragments.paste_fragment(db, user, file_id, body)
