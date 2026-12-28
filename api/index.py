import os, re, time, logging
from datetime import date
from typing import Literal
import bcrypt, jwt
from fastapi import FastAPI, Depends, HTTPException
from fastapi.security import HTTPBearer
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, String, ForeignKey, JSON, select
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import NullPool

SECRET = os.getenv("SECRET_KEY", "")
# Name the driver explicitly: SQLAlchemy 2.1 no longer assumes psycopg2.
URL = re.sub(r"^postgres(ql)?://", "postgresql+psycopg2://", os.getenv("DATABASE_URL", "").strip())
engine = None

class Base(DeclarativeBase): pass
class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    email: Mapped[str] = mapped_column(String(120), unique=True)
    pw: Mapped[str] = mapped_column(String(100))
    role: Mapped[str] = mapped_column(String(10), default="employee")
    earned: Mapped[int] = mapped_column(default=12)
    casual: Mapped[int] = mapped_column(default=6)
    sick: Mapped[int] = mapped_column(default=8)
    paid: Mapped[str] = mapped_column(String(7), default="")  # last month paid, YYYY-MM
class Leave(Base):
    __tablename__ = "leaves"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    type: Mapped[str] = mapped_column(String(12))
    start: Mapped[date]
    end: Mapped[date]
    reason: Mapped[str] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(10), default="Pending")
class Course(Base):
    __tablename__ = "courses"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    title: Mapped[str] = mapped_column(String(120))
    progress: Mapped[int] = mapped_column(default=0)

# bcrypt reads at most 72 bytes, and newer versions raise an error on longer input.
class Record(Base):
    __tablename__ = "records"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(12))
    info: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(10))

SELF = ("attendance", "regularize", "overtime", "expense", "profile")
APPROVAL = ("regularize", "overtime", "expense", "profile")
PRIVATE = ("salary", "profile", "checklist", "revoke")  # own, or HR only
def revoked(s, uid): return s.scalar(select(Record.id).where(Record.kind == "revoke", Record.user_id == uid).limit(1))

def hashed(p): return bcrypt.hashpw(p.encode()[:72], bcrypt.gensalt()).decode()

def init():
    global engine
    if engine: return
    e = create_engine(URL, poolclass=NullPool)
    Base.metadata.create_all(e)
    with Session(e) as s:
        seed = os.getenv("SEED_PASSWORD", "")
        if not s.scalar(select(User).limit(1)):
            if len(seed) < 8: raise RuntimeError("SEED_PASSWORD")
            for r in ("employee", "manager", "hr"):
                s.add(User(name="HR" if r == "hr" else r.title(), email=f"{r}@workhub.local", pw=hashed(seed), role=r))
            try:
                s.commit()
            except IntegrityError:  # another instance seeded the accounts first
                s.rollback()
    engine = e

app = FastAPI()

@app.middleware("http")
async def setup(request, call_next):
    missing = [n for n, v in (("DATABASE_URL", URL), ("SECRET_KEY", SECRET)) if not v]
    if missing:
        return JSONResponse({"detail": "Server setup: add " + " and ".join(missing) + " in Vercel, then redeploy."}, 503)
    if len(SECRET) < 32:
        return JSONResponse({"detail": "Server setup: SECRET_KEY must be at least 32 characters. Change it in Vercel, then redeploy."}, 503)
    try:
        init()
    except Exception as x:
        logging.exception("Setup failed")
        why = "set SEED_PASSWORD (8+ characters)" if str(x) == "SEED_PASSWORD" else f"database connection failed ({type(x).__name__}). Check DATABASE_URL"
        return JSONResponse({"detail": f"Server setup: {why}, then redeploy."}, 503)
    return await call_next(request)

def db():
    with Session(engine) as s:
        yield s

bearer = HTTPBearer(auto_error=False)

def me(c=Depends(bearer), s: Session = Depends(db)):
    if not c: raise HTTPException(401, "Sign in again")
    try:
        uid = int(jwt.decode(c.credentials, SECRET, algorithms=["HS256"], options={"require": ["exp", "sub"]})["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Sign in again")
    u = s.get(User, uid)
    if not u or revoked(s, u.id): raise HTTPException(401, "Sign in again")
    return u

def need(*roles):
    def check(u: User = Depends(me)):
        if u.role not in roles: raise HTTPException(403, "You don't have access to this")
        return u
    return check
boss, hr = need("manager", "hr"), need("hr")

def get(s, model, id):
    row = s.get(model, id, with_for_update=True)
    if not row: raise HTTPException(404, "Not found")
    return row

def pub(u): return {k: getattr(u, k) for k in ("id", "name", "email", "role", "earned", "casual", "sick", "paid")}
def row(x): return {c.name: getattr(x, c.name) for c in x.__table__.columns}

Password = Field(min_length=8, max_length=64)
class Login(BaseModel): email: str; password: str = Field(max_length=64)
class NewUser(BaseModel): name: str = Field(min_length=1, max_length=80); email: str = Field(min_length=3, max_length=120); password: str = Password
class NewLeave(BaseModel): type: Literal["Earned", "Casual", "Sick", "Bereavement", "Optional"]; start: date; end: date; reason: str = Field(min_length=1, max_length=300)
class Decision(BaseModel): status: Literal["Approved", "Rejected"]
class Grant(BaseModel): type: Literal["earned", "casual", "sick"]; days: int = Field(ge=1, le=30)
class Assign(BaseModel): user_id: int; title: str = Field(min_length=1, max_length=120)
class Progress(BaseModel): progress: int = Field(ge=0, le=100)

@app.post("/api/login")
def login(b: Login, s: Session = Depends(db)):
    u = s.scalar(select(User).where(User.email == b.email.strip().lower()))
    if not u or not bcrypt.checkpw(b.password.encode()[:72], u.pw.encode()) or revoked(s, u.id):
        raise HTTPException(401, "Email or password is incorrect")
    return {"token": jwt.encode({"sub": str(u.id), "exp": int(time.time()) + 28800}, SECRET, "HS256")}

@app.get("/api/data")
def data(u: User = Depends(me), s: Session = Depends(db)):
    admin = u.role != "employee"
    users = s.scalars(select(User).order_by(User.id)).all() if admin else [u]
    def rows(m, everyone):
        q = select(m).order_by(m.id)
        return [row(x) for x in s.scalars(q if everyone else q.where(m.user_id == u.id))]
    seen = [pub(x) for x in users]
    if u.role == "manager":  # payroll is private: managers see only their own
        for x in seen:
            if x["id"] != u.id: x.pop("paid")
    return {"me": pub(u), "users": seen, "leaves": rows(Leave, admin), "courses": rows(Course, admin),
            "records": [row(r) for r in s.scalars(select(Record).order_by(Record.id))
                        if r.kind == "policy" or r.user_id == u.id or u.role == "hr" or (admin and r.kind not in PRIVATE)]}

@app.post("/api/users")
def add_user(b: NewUser, _=Depends(boss), s: Session = Depends(db)):
    email = b.email.strip().lower()
    if s.scalar(select(User).where(User.email == email)): raise HTTPException(409, "That email already exists")
    s.add(User(name=b.name, email=email, pw=hashed(b.password))); s.commit()

@app.post("/api/leaves")
def apply(b: NewLeave, u: User = Depends(me), s: Session = Depends(db)):
    if b.end < b.start: raise HTTPException(422, "End date is before start date")
    s.add(Leave(user_id=u.id, **b.model_dump())); s.commit()

@app.patch("/api/leaves/{id}")
def decide(id: int, b: Decision, u: User = Depends(boss), s: Session = Depends(db)):
    l = get(s, Leave, id)
    if l.user_id == u.id: raise HTTPException(403, "You can't decide your own leave")
    if u.role != "hr" and l.type in ("Bereavement", "Optional"): raise HTTPException(403, "Only HR can decide this")
    if l.status != "Pending": raise HTTPException(409, "Already decided")
    if b.status == "Approved" and l.type in ("Earned", "Casual", "Sick"):
        owner, days = get(s, User, l.user_id), (l.end - l.start).days + 1
        left = getattr(owner, l.type.lower())
        if days > left: raise HTTPException(409, "Not enough leave balance")
        setattr(owner, l.type.lower(), left - days)
    l.status = b.status; s.commit()

@app.post("/api/users/{id}/leave")
def grant(id: int, b: Grant, u: User = Depends(boss), s: Session = Depends(db)):
    if id == u.id: raise HTTPException(403, "You can't give yourself leave")
    x = get(s, User, id); setattr(x, b.type, getattr(x, b.type) + b.days); s.commit()

@app.post("/api/courses")
def assign(b: Assign, _=Depends(boss), s: Session = Depends(db)):
    get(s, User, b.user_id); s.add(Course(**b.model_dump())); s.commit()

@app.patch("/api/courses/{id}")
def progress(id: int, b: Progress, u: User = Depends(me), s: Session = Depends(db)):
    c = get(s, Course, id)
    if u.role != "hr" and (c.user_id != u.id or b.progress == 100 or c.progress == 100):
        raise HTTPException(403, "Only HR can do this")
    c.progress = b.progress; s.commit()

@app.post("/api/payroll/{id}")
def pay(id: int, _=Depends(hr), s: Session = Depends(db)):
    get(s, User, id).paid = date.today().strftime("%Y-%m"); s.commit()

class NewRecord(BaseModel): user_id: int | None = None; info: dict[str, str] = Field(min_length=1, max_length=8)
class Status(BaseModel): status: Literal["Approved", "Rejected", "Done"]

@app.post("/api/records/{kind}")
def add_record(kind: str, b: NewRecord, u: User = Depends(me), s: Session = Depends(db)):
    if kind not in SELF + ("shift", "goal", "salary", "checklist", "revoke", "policy"): raise HTTPException(404, "Not found")
    if kind in ("salary", "checklist", "revoke", "policy") and u.role != "hr": raise HTTPException(403, "Only HR can do this")
    if kind in ("shift", "goal") and u.role == "employee": raise HTTPException(403, "You don't have access to this")
    if any(len(v) > 300 for v in b.info.values()): raise HTTPException(422, "Text is too long")
    numbers = {"salary": ("gross", "pf", "esi", "pt", "tds", "lwf"), "expense": ("amount",), "overtime": ("hours",)}.get(kind, ())
    for k in numbers:
        try: ok = 0 <= float(b.info.get(k, "")) <= 1e8
        except ValueError: ok = False
        if not ok: raise HTTPException(422, f"Enter a valid number for {k}")
    uid = u.id if kind in SELF + ("policy",) or not b.user_id else b.user_id
    get(s, User, uid)
    if kind == "revoke" and uid == u.id: raise HTTPException(403, "You can't remove your own access")
    status = "Pending" if kind in APPROVAL else "Open" if kind == "checklist" else "Active"
    s.add(Record(user_id=uid, kind=kind, info=b.info, status=status)); s.commit()

@app.patch("/api/records/{id}")
def set_record(id: int, b: Status, u: User = Depends(boss), s: Session = Depends(db)):
    r = get(s, Record, id)
    if r.kind == "checklist":
        if u.role != "hr" or b.status != "Done" or r.status != "Open": raise HTTPException(403, "Only HR can do this")
    else:
        if r.user_id == u.id: raise HTTPException(403, "You can't decide your own request")
        if r.kind == "profile" and u.role != "hr": raise HTTPException(403, "Only HR can decide this")
        if r.status != "Pending" or b.status == "Done": raise HTTPException(409, "Already decided")
    r.status = b.status; s.commit()
