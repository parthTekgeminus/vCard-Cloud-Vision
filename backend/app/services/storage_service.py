from botocore.exceptions import NoCredentialsError
import boto3
import uuid
from botocore.exceptions import ClientError
from app.core.config import settings

_s3_client = None

def _get_client():
    global _s3_client
    if _s3_client is None:
        if  not settings.LOGO_BUCKET_NAME:
            raise RuntimeError("LOGO_BUCKET_NAME is not configured")
        _s3_client = boto3.client(
            "s3",
            region_name=settings.AWS_REGION,
            aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
            aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
        )
    return _s3_client

def upload_logo(image_bytes: bytes, contact_id: str, content_type: str = "image/png") -> dict:
    """Uploads extracted logo bytes to S3, returns storage key + public URL."""
    client = _get_client()
    ext = "png" if content_type == "image/png" else "jpg"
    key = f"logos/{contact_id}/logo_{uuid.uuid4().hex[:8]}.{ext}"

    try:
        client.put_object(
            Bucket=settings.LOGO_BUCKET_NAME,
            Key=key,
            Body=image_bytes,
            ContentType=content_type,
            CacheControl="public, max-age=31536000, immutable",
        )
    except NoCredentialsError as e:
        raise RuntimeError(f"AWS credientials not available: {e}")
    except ClientError as e:
        raise RuntimeError(f"Logo upload failed: {e}")
    return {
        "logo_storage_key": key,
        "logo_url": f"https://{settings.LOGO_CDN_DOMAIN}/{key}",
    }


def upload_card_image(image_bytes: bytes, job_id: str, side: str = "front", content_type: str = "image/jpeg") -> dict:
    """Uploads the full card scan to S3, returns storage key + public URL."""
    client = _get_client()
    ext = "png" if content_type == "image/png" else "jpg"
    key = f"cards/{job_id}/{side}_{uuid.uuid4().hex[:8]}.{ext}"

    try:
        client.put_object(
            Bucket=settings.LOGO_BUCKET_NAME,
            Key=key,
            Body=image_bytes,
            ContentType=content_type,
            CacheControl="public, max-age=31536000, immutable",
        )
    except NoCredentialsError as e:
        raise RuntimeError(f"AWS credentials not available: {e}")
    except ClientError as e:
        raise RuntimeError(f"Card image upload failed: {e}")
    return {
        f"{side}_image_storage_key": key,
        f"{side}_image_url": f"https://{settings.LOGO_CDN_DOMAIN}/{key}",
    }

def delete_logo(storage_key: str) -> None:
    """Called on contact deletion / right-to-be-forgotten requests."""
    client = _get_client()
    try:
        client.delete_object(Bucket=settings.BUCKET_NAME, Key=storage_key)
    except ClientError as e:
        raise RuntimeError(f"Logo delete failed: {e}")
