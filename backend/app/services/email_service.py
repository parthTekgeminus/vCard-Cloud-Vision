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

async def send_verification_email(email: str, token: str) -> None:
    verification_link = f"http://localhost:5173/verify-email?token={token}"
    
    subject = "Verify your Visiting Card Extractor Account"
    
    # HTML body
    body_html = f"""
    <html>
    <head></head>
    <body>
      <h2>Welcome to vCard Cloud Vision!</h2>
      <p>Please verify your email address by clicking the link below:</p>
      <a href="{verification_link}">{verification_link}</a>
      <br><br>
      <p>If you did not request this, please ignore this email.</p>
    </body>
    </html>
    """
    
    # Text body
    body_text = (
        f"Welcome to vCard Cloud Vision!\r\n"
        f"Please verify your email address by visiting the link below:\r\n"
        f"{verification_link}\r\n"
        f"If you did not request this, please ignore this email."
    )
    
    try:
        response = ses_client.send_email(
            Destination={
                'ToAddresses': [email],
            },
            Message={
                'Body': {
                    'Html': {
                        'Charset': 'UTF-8',
                        'Data': body_html,
                    },
                    'Text': {
                        'Charset': 'UTF-8',
                        'Data': body_text,
                    },
                },
                'Subject': {
                    'Charset': 'UTF-8',
                    'Data': subject,
                },
            },
            Source=sender_email,
        )
        logger.info(f"Verification email sent to {email}. MessageId: {response['MessageId']}")
    except ClientError as e:
        logger.error(f"Failed to send email via SES to {email}. Error: {e.response['Error']['Message']}")
