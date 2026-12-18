from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from pydantic import BaseModel, Field, field_validator
from passlib.context import CryptContext
from jose import JWTError, jwt
import os
import re
import time
from dotenv import load_dotenv

from database import get_db
from models.user import User
from sqlalchemy.orm import Session

load_dotenv()

router = APIRouter()

SECRET_KEY = os.getenv("SECRET_KEY")
if not SECRET_KEY or SECRET_KEY == "your-secret-key-change-this-in-production":
    raise RuntimeError("请在 .env 中配置 SECRET_KEY，不能使用默认占位值")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

# 登录失败限流：同一用户名 5 分钟内最多失败 5 次
_login_failures = {}
MAX_LOGIN_FAILURES = 5
LOGIN_WINDOW_SECONDS = 300


def _too_many_failures(key: str) -> bool:
    now = time.time()
    hits = [t for t in _login_failures.get(key, []) if now - t < LOGIN_WINDOW_SECONDS]
    _login_failures[key] = hits
    return len(hits) >= MAX_LOGIN_FAILURES

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=50, pattern=r"^\S+$", description="用户名（3-50 位，不允许包含空白字符）")
    email: Optional[str] = Field(default=None, max_length=100)
    password: str = Field(min_length=6, max_length=72)

    @field_validator("username", mode="before")
    @classmethod
    def strip_username(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("email")
    @classmethod
    def check_email(cls, value):
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("邮箱不能为空")
        if not EMAIL_RE.match(value):
            raise ValueError("邮箱格式不正确")
        return value

class UserLogin(BaseModel):
    username: str
    password: str

class Token(BaseModel):
    access_token: str
    token_type: str

class UserResponse(BaseModel):
    id: int
    username: str
    email: Optional[str] = None
    role: str = "user"
    avatar: Optional[str] = None
    nickname: Optional[str] = None
    bio: Optional[str] = None
    created_at: Optional[str] = None

class ProfileUpdate(BaseModel):
    nickname: Optional[str] = Field(default=None, max_length=50)
    bio: Optional[str] = Field(default=None, max_length=500)
    avatar: Optional[str] = Field(default=None, max_length=255)

    @field_validator("nickname")
    @classmethod
    def check_nickname(cls, value):
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("昵称不能为空")
        return value

    @field_validator("bio")
    @classmethod
    def strip_bio(cls, value):
        return value.strip() if isinstance(value, str) else value

def verify_password(plain_password, hashed_password):
    return pwd_context.verify(plain_password, hashed_password)

def get_password_hash(password):
    return pwd_context.hash(password)

def create_access_token(data: dict, expires_delta: Optional[timedelta] = None):
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=15)
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt

async def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    user = db.query(User).filter(User.username == username).first()
    if user is None:
        raise credentials_exception
    return user


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    """管理员专属接口的依赖，非管理员返回 403"""
    if (current_user.role or "user") != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="需要管理员权限")
    return current_user

@router.post("/register", response_model=UserResponse, status_code=201)
async def register(user: UserCreate, db: Session = Depends(get_db)):
    if user.email and not EMAIL_RE.match(user.email):
        raise HTTPException(status_code=400, detail="邮箱格式不正确")
    db_user = db.query(User).filter(User.username == user.username).first()
    if db_user:
        raise HTTPException(status_code=400, detail="Username already registered")
    if user.email:
        db_user = db.query(User).filter(User.email == user.email).first()
        if db_user:
            raise HTTPException(status_code=400, detail="Email already registered")
    
    hashed_password = get_password_hash(user.password)
    db_user = User(
        username=user.username,
        email=user.email,
        password_hash=hashed_password,
        nickname=user.username
    )
    db.add(db_user)
    db.commit()
    db.refresh(db_user)
    return db_user.to_dict()

@router.post("/login", response_model=Token)
async def login(form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    attempt_key = form_data.username.strip().lower()
    if _too_many_failures(attempt_key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="尝试次数过多，请 5 分钟后再试",
        )

    user = db.query(User).filter(User.username == form_data.username).first()
    if not user or not verify_password(form_data.password, user.password_hash):
        _login_failures.setdefault(attempt_key, []).append(time.time())
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    _login_failures.pop(attempt_key, None)
    access_token_expires = timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = create_access_token(
        data={"sub": user.username}, expires_delta=access_token_expires
    )
    return {"access_token": access_token, "token_type": "bearer"}

@router.get("/profile", response_model=UserResponse)
async def get_profile(current_user: User = Depends(get_current_user)):
    return current_user.to_dict()


@router.put("/profile", response_model=UserResponse)
async def update_profile(
    payload: ProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    data = payload.model_dump(exclude_unset=True)
    if "nickname" in data and data["nickname"] is not None:
        nickname = data["nickname"].strip()
        if not nickname:
            raise HTTPException(status_code=400, detail="昵称不能为空")
        current_user.nickname = nickname
    if "bio" in data and data["bio"] is not None:
        current_user.bio = data["bio"]
    if "avatar" in data and data["avatar"] is not None:
        avatar = data["avatar"].strip()
        if avatar and not avatar.startswith("/uploads/"):
            raise HTTPException(status_code=400, detail="头像必须使用已上传的图片地址")
        current_user.avatar = avatar or None

    db.commit()
    db.refresh(current_user)
    return current_user.to_dict()
