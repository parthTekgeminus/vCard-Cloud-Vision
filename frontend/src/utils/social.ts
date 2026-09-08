/**
 * Social media platform detection and branding utility.
 * Identifies platforms from URLs or handles and provides platform name, icons, and colors.
 */

export interface SocialPlatformInfo {
  name: string;
  icon: string;
  color: string;
  bg: string;
  borderColor: string;
}

const PLATFORMS: {
  match: RegExp;
  info: SocialPlatformInfo;
}[] = [
  {
    match: /(?:^|\W)(?:instagram\.com|instagr\.am)(?:\/|$)/i,
    info: {
      name: "Instagram",
      icon: "fa-brands fa-instagram",
      color: "#e1306c",
      bg: "rgba(225, 48, 108, 0.1)",
      borderColor: "rgba(225, 48, 108, 0.3)",
    },
  },
  {
    match: /(?:^|\W)(?:facebook\.com|fb\.com|fb\.me|fb\.watch)(?:\/|$)/i,
    info: {
      name: "Facebook",
      icon: "fa-brands fa-facebook",
      color: "#1877f2",
      bg: "rgba(24, 119, 242, 0.1)",
      borderColor: "rgba(24, 119, 242, 0.3)",
    },
  },
  {
    match: /(?:^|\W)(?:linkedin\.com)(?:\/|$)/i,
    info: {
      name: "LinkedIn",
      icon: "fa-brands fa-linkedin",
      color: "#0a66c2",
      bg: "rgba(10, 102, 194, 0.1)",
      borderColor: "rgba(10, 102, 194, 0.3)",
    },
  },
  {
    match: /(?:^|\W)(?:twitter\.com|x\.com)(?:\/|$)/i,
    info: {
      name: "Twitter / X",
      icon: "fa-brands fa-x-twitter",
      color: "#0f172a",
      bg: "rgba(15, 23, 42, 0.08)",
      borderColor: "rgba(15, 23, 42, 0.25)",
    },
  },
  {
    match: /(?:^|\W)(?:wa\.me|whatsapp\.com|api\.whatsapp\.com)(?:\/|$)/i,
    info: {
      name: "WhatsApp",
      icon: "fa-brands fa-whatsapp",
      color: "#25d366",
      bg: "rgba(37, 211, 102, 0.12)",
      borderColor: "rgba(37, 211, 102, 0.35)",
    },
  },
  {
    match: /(?:^|\W)(?:youtube\.com|youtu\.be)(?:\/|$)/i,
    info: {
      name: "YouTube",
      icon: "fa-brands fa-youtube",
      color: "#ff0000",
      bg: "rgba(255, 0, 0, 0.1)",
      borderColor: "rgba(255, 0, 0, 0.3)",
    },
  },
  {
    match: /(?:^|\W)(?:github\.com)(?:\/|$)/i,
    info: {
      name: "GitHub",
      icon: "fa-brands fa-github",
      color: "#24292e",
      bg: "rgba(36, 41, 46, 0.1)",
      borderColor: "rgba(36, 41, 46, 0.25)",
    },
  },
  {
    match: /(?:^|\W)(?:t\.me|telegram\.me)(?:\/|$)/i,
    info: {
      name: "Telegram",
      icon: "fa-brands fa-telegram",
      color: "#229ed9",
      bg: "rgba(34, 158, 217, 0.1)",
      borderColor: "rgba(34, 158, 217, 0.3)",
    },
  },
  {
    match: /(?:^|\W)(?:threads\.net)(?:\/|$)/i,
    info: {
      name: "Threads",
      icon: "fa-brands fa-threads",
      color: "#0f172a",
      bg: "rgba(15, 23, 42, 0.08)",
      borderColor: "rgba(15, 23, 42, 0.25)",
    },
  },
  {
    match: /(?:^|\W)(?:tiktok\.com)(?:\/|$)/i,
    info: {
      name: "TikTok",
      icon: "fa-brands fa-tiktok",
      color: "#000000",
      bg: "rgba(0, 0, 0, 0.08)",
      borderColor: "rgba(0, 0, 0, 0.25)",
    },
  },
  {
    match: /(?:^|\W)(?:pinterest\.com|pin\.it)(?:\/|$)/i,
    info: {
      name: "Pinterest",
      icon: "fa-brands fa-pinterest",
      color: "#bd081c",
      bg: "rgba(189, 8, 28, 0.1)",
      borderColor: "rgba(189, 8, 28, 0.3)",
    },
  },
  {
    match: /(?:^|\W)(?:snapchat\.com)(?:\/|$)/i,
    info: {
      name: "Snapchat",
      icon: "fa-brands fa-snapchat",
      color: "#eab308",
      bg: "rgba(234, 179, 8, 0.15)",
      borderColor: "rgba(234, 179, 8, 0.35)",
    },
  },
  {
    match: /(?:^|\W)(?:reddit\.com)(?:\/|$)/i,
    info: {
      name: "Reddit",
      icon: "fa-brands fa-reddit",
      color: "#ff4500",
      bg: "rgba(255, 69, 0, 0.1)",
      borderColor: "rgba(255, 69, 0, 0.3)",
    },
  },
];

/**
 * Detects the social media platform based on an entered link or handle.
 * Returns the platform name, icon, and styling info, or null if not recognized.
 */
export function detectSocialPlatform(input: string | null | undefined): SocialPlatformInfo | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  for (const p of PLATFORMS) {
    if (p.match.test(trimmed)) {
      return p.info;
    }
  }

  // Also match pure platform name keywords if user typed just the platform name or handle prefix
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("instagram") || lower.startsWith("insta")) {
    return PLATFORMS[0].info;
  }
  if (lower.startsWith("facebook") || lower.startsWith("fb")) {
    return PLATFORMS[1].info;
  }
  if (lower.startsWith("linkedin")) {
    return PLATFORMS[2].info;
  }
  if (lower.startsWith("twitter") || lower.startsWith("x.com")) {
    return PLATFORMS[3].info;
  }
  if (lower.startsWith("whatsapp")) {
    return PLATFORMS[4].info;
  }
  if (lower.startsWith("youtube")) {
    return PLATFORMS[5].info;
  }
  if (lower.startsWith("github")) {
    return PLATFORMS[6].info;
  }

  return null;
}
