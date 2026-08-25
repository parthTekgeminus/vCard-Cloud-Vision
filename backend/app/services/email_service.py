import logging
import os
import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger(__name__)

# Initialize boto3 SES client using environment variables
# If AWS credentials are in the environment, boto3 will automatically pick them up.
aws_region = os.getenv("AWS_REGION", "ap-south-1")
sender_email = os.getenv("AWS_SES_SENDER_EMAIL", "noreply@jsgbiznetwork.com")

ses_client = boto3.client('ses', region_name=aws_region)

def get_email_template(title: str, preheader: str, content_html: str) -> str:
    return f"""
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>{title}</title>
        <style>
            body {{
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                background-color: #f4f4f5;
                margin: 0;
                padding: 0;
                color: #27272a;
                line-height: 1.6;
            }}
            .container {{
                max-width: 600px;
                margin: 40px auto;
                background-color: #ffffff;
                border-radius: 12px;
                overflow: hidden;
                box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);
            }}
            .header {{
                background-color: #18181b;
                padding: 32px 40px;
                text-align: center;
            }}
            .header h1 {{
                color: #ffffff;
                margin: 0;
                font-size: 24px;
                font-weight: 600;
                letter-spacing: -0.02em;
            }}
            .content {{
                padding: 40px;
            }}
            .footer {{
                background-color: #fafafa;
                padding: 24px 40px;
                text-align: center;
                font-size: 13px;
                color: #a1a1aa;
                border-top: 1px solid #f4f4f5;
            }}
            .btn {{
                display: inline-block;
                background-color: #18181b;
                color: #ffffff;
                text-decoration: none;
                padding: 14px 28px;
                border-radius: 8px;
                font-weight: 500;
                margin: 24px 0;
            }}
            .otp-box {{
                background-color: #f4f4f5;
                border: 1px solid #e4e4e7;
                border-radius: 8px;
                padding: 20px;
                text-align: center;
                font-size: 32px;
                font-weight: 700;
                letter-spacing: 0.25em;
                color: #18181b;
                margin: 24px 0;
            }}
        </style>
    </head>
    <body>
        <div style="display: none; max-height: 0px; overflow: hidden;">{preheader}</div>
        <div class="container">
            <div class="header">
                <h1>vCard Cloud Vision</h1>
            </div>
            <div class="content">
                {content_html}
            </div>
            <div class="footer">
                &copy; 2026 JSG Biz Network. All rights reserved.<br>
                If you did not request this email, please ignore it.
            </div>
        </div>
    </body>
    </html>
    """

async def send_verification_email(email: str, token: str) -> None:
    verification_link = f"http://localhost:5173/verify-email?token={token}"
    subject = "Verify your vCard Cloud Vision Account"
    
    content_html = f"""
        <h2 style="margin-top: 0; color: #18181b; font-size: 20px;">Welcome to vCard Cloud Vision!</h2>
        <p style="color: #52525b;">Thank you for signing up. To get started and unlock all features, please verify your email address by clicking the button below.</p>
        <div style="text-align: center;">
            <a href="{verification_link}" class="btn" style="color: #ffffff;">Verify Email Address</a>
        </div>
        <p style="color: #a1a1aa; font-size: 14px; margin-top: 32px;">Or copy and paste this link into your browser:<br>
        <a href="{verification_link}" style="color: #3b82f6; word-break: break-all;">{verification_link}</a></p>
    """
    
    body_html = get_email_template("Verify your Email", "Please verify your email address to get started.", content_html)
    
    body_text = (
        f"Welcome to vCard Cloud Vision!\r\n\r\n"
        f"Please verify your email address by visiting the link below:\r\n"
        f"{verification_link}\r\n\r\n"
        f"If you did not request this, please ignore this email."
    )
    
    try:
        response = ses_client.send_email(
            Destination={'ToAddresses': [email]},
            Message={
                'Body': {
                    'Html': {'Charset': 'UTF-8', 'Data': body_html},
                    'Text': {'Charset': 'UTF-8', 'Data': body_text},
                },
                'Subject': {'Charset': 'UTF-8', 'Data': subject},
            },
            Source=sender_email,
        )
        logger.info(f"Verification email sent to {email}. MessageId: {response['MessageId']}")
    except ClientError as e:
        logger.error(f"Failed to send email via SES to {email}. Error: {e.response['Error']['Message']}")


async def send_password_reset_email(email: str, otp: str) -> None:
    subject = "Your Password Reset Code"
    
    content_html = f"""
        <h2 style="margin-top: 0; color: #18181b; font-size: 20px;">Reset Your Password</h2>
        <p style="color: #52525b;">We received a request to reset the password for your vCard Cloud Vision account. Enter the following 6-digit code to proceed:</p>
        <div class="otp-box">{otp}</div>
        <p style="color: #52525b;">This code will expire in 10 minutes.</p>
        <p style="color: #a1a1aa; font-size: 14px; margin-top: 32px;">If you did not request a password reset, no further action is required and your password will remain unchanged.</p>
    """
    
    body_html = get_email_template("Reset Your Password", f"Your password reset code is {otp}.", content_html)
    
    body_text = (
        f"Reset Your Password\r\n\r\n"
        f"We received a request to reset the password for your vCard Cloud Vision account. "
        f"Enter the following 6-digit code to proceed:\r\n\r\n"
        f"{otp}\r\n\r\n"
        f"This code will expire in 10 minutes.\r\n"
        f"If you did not request this, please ignore this email."
    )
    
    try:
        response = ses_client.send_email(
            Destination={'ToAddresses': [email]},
            Message={
                'Body': {
                    'Html': {'Charset': 'UTF-8', 'Data': body_html},
                    'Text': {'Charset': 'UTF-8', 'Data': body_text},
                },
                'Subject': {'Charset': 'UTF-8', 'Data': subject},
            },
            Source=sender_email,
        )
        logger.info(f"Password reset OTP email sent to {email}. MessageId: {response['MessageId']}")
    except ClientError as e:
        logger.error(f"Failed to send OTP email via SES to {email}. Error: {e.response['Error']['Message']}")
