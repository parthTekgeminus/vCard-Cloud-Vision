import os
import asyncio
import uuid
import logging
from typing import Optional
import httpx
import boto3
from botocore.exceptions import NoCredentialsError, ClientError
from app.core.config import settings
from app.services.cloud_clock import ensure_cloud_clock_synced

logger = logging.getLogger(__name__)

_s3_client = None
LOCAL_UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "uploads")


def _get_client():
    global _s3_client
    ensure_cloud_clock_synced()
    if _s3_client is None:
        if not settings.LOGO_BUCKET_NAME:
            return None
        try:
            _s3_client = boto3.client(
                "s3",
                region_name=settings.AWS_REGION,
                aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
                aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
            )
        except Exception as e:
            logger.warning(f"Could not initialize S3 client: {e}")
            return None
    return _s3_client


def _save_local(key: str, data: bytes) -> str:
    local_path = os.path.join(LOCAL_UPLOAD_DIR, key.replace("/", os.sep))
    os.makedirs(os.path.dirname(local_path), exist_ok=True)
    with open(local_path, "wb") as f:
        f.write(data)
    return local_path


def _read_local(key: str) -> Optional[bytes]:
    local_path = os.path.join(LOCAL_UPLOAD_DIR, key.replace("/", os.sep))
    if os.path.exists(local_path):
        with open(local_path, "rb") as f:
            return f.read()
    return None


def upload_logo(image_bytes: bytes, contact_id: str, content_type: str = "image/png") -> dict:
    """Uploads extracted logo bytes to S3 (or local fallback), returns storage key + public URL."""
    ext = "png" if content_type == "image/png" else "jpg"
    key = f"logos/{contact_id}/logo_{uuid.uuid4().hex[:8]}.{ext}"

    # Always persist locally as a durable local cache/fallback
    _save_local(key, image_bytes)

    client = _get_client()
    if client and settings.LOGO_BUCKET_NAME:
        try:
            client.put_object(
                Bucket=settings.LOGO_BUCKET_NAME,
                Key=key,
                Body=image_bytes,
                ContentType=content_type,
                CacheControl="public, max-age=31536000, immutable",
            )
            cdn_domain = settings.LOGO_CDN_DOMAIN or f"{settings.LOGO_BUCKET_NAME}.s3.{settings.AWS_REGION}.amazonaws.com"
            return {
                "logo_storage_key": key,
                "logo_url": f"https://{cdn_domain}/{key}",
            }
        except (NoCredentialsError, ClientError) as e:
            logger.warning(f"S3 logo upload failed ({e}), using local reference.")

    return {
        "logo_storage_key": key,
        "logo_url": f"/uploads/{key}",
    }


def upload_card_image(image_bytes: bytes, job_id: str, side: str = "front", content_type: str = "image/jpeg") -> dict:
    """Uploads the full card scan to S3 (or local fallback), returns storage key + public URL."""
    ext = "png" if content_type == "image/png" else "jpg"
    key = f"cards/{job_id}/{side}_{uuid.uuid4().hex[:8]}.{ext}"

    # Always persist locally as a durable local cache/fallback
    _save_local(key, image_bytes)

    client = _get_client()
    if client and settings.LOGO_BUCKET_NAME:
        try:
            client.put_object(
                Bucket=settings.LOGO_BUCKET_NAME,
                Key=key,
                Body=image_bytes,
                ContentType=content_type,
                CacheControl="public, max-age=31536000, immutable",
            )
            cdn_domain = settings.LOGO_CDN_DOMAIN or f"{settings.LOGO_BUCKET_NAME}.s3.{settings.AWS_REGION}.amazonaws.com"
            return {
                f"{side}_image_storage_key": key,
                f"{side}_image_url": f"https://{cdn_domain}/{key}",
            }
        except (NoCredentialsError, ClientError) as e:
            logger.warning(f"S3 card image upload failed ({e}), using local reference.")

    return {
        f"{side}_image_storage_key": key,
        f"{side}_image_url": f"/uploads/{key}",
    }


async def get_card_image_bytes(storage_key_or_url: str) -> bytes:
    """
    Durable image loader for Inngest background workers and retries.
    Fetches image bytes from local disk cache, S3, or remote URL.
    """
    if not storage_key_or_url:
        raise ValueError("storage_key_or_url cannot be empty")

    # 1. Try local disk cache first
    clean_key = storage_key_or_url
    if "https://" in clean_key or "http://" in clean_key:
        # Extract path part if it's a URL
        parts = clean_key.split("/", 3)
        if len(parts) >= 4:
            clean_key = parts[3]
    elif clean_key.startswith("/uploads/"):
        clean_key = clean_key.replace("/uploads/", "")

    local_bytes = await asyncio.to_thread(_read_local, clean_key)
    if local_bytes:
        return local_bytes

    # 2. Try S3 fetch if key exists
    if not storage_key_or_url.startswith("http"):
        def read_s3_image():
            client = _get_client()
            if not client or not settings.LOGO_BUCKET_NAME:
                return None
            try:
                response = client.get_object(Bucket=settings.LOGO_BUCKET_NAME, Key=storage_key_or_url)
                data = response["Body"].read()
                _save_local(storage_key_or_url, data)
                return data
            except Exception as exc:
                logger.warning("Failed to fetch %s from S3: %s", storage_key_or_url, exc)
                return None

        data = await asyncio.to_thread(read_s3_image)
        if data:
            return data

    # 3. Try HTTP fetch if it's a remote URL
    if storage_key_or_url.startswith("http://") or storage_key_or_url.startswith("https://"):
        async with httpx.AsyncClient(timeout=30.0) as http_client:
            resp = await http_client.get(storage_key_or_url)
            if resp.status_code == 200:
                data = resp.content
                await asyncio.to_thread(_save_local, clean_key, data)
                return data
            raise RuntimeError(f"HTTP fetch failed for {storage_key_or_url}: status {resp.status_code}")

    raise FileNotFoundError(f"Could not load image bytes for {storage_key_or_url}")


def delete_logo(storage_key: str) -> None:
    """Called on contact deletion / right-to-be-forgotten requests."""
    client = _get_client()
    if client and settings.LOGO_BUCKET_NAME:
        try:
            client.delete_object(Bucket=settings.LOGO_BUCKET_NAME, Key=storage_key)
        except ClientError as e:
            logger.warning(f"Logo delete failed: {e}")
