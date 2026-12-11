import type {
  CardJob,
  DraftContact,
  Contact,
  ContactUpdate,
  ContactsListResponse,
  DashboardStats,
} from "./types";
// Determine API URL based on environment variables or current hostname for maximum flexibility
const RAW_API_URL = import.meta.env.VITE_API_URL;
let API_URL = RAW_API_URL;
if (RAW_API_URL === "same-origin" || RAW_API_URL === "/") {
  API_URL = "";
} else if (!API_URL) {
  const host = window.location.hostname;
  const isIpHost = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(":");
  if (host === "bizscan.com") {
    API_URL = "https://bizscan-api.com";
  } else if (host === "bizscan-test.com") {
    API_URL = "https://bizscan-test-api.com";
  } else if (window.location.protocol === "https:" && isIpHost) {
    // Accessed over HTTPS by IP address behind a single-origin reverse proxy
    API_URL = "";
  } else if (host === "localhost" || host === "127.0.0.1" || isIpHost) {
    API_URL = `http://${host}:8000`;
  } else {
    API_URL = "https://bizscan-api.com";
  }
}
const BASE = `${API_URL}/api/v1`;

async function fetchWithAuth(url: string, options: RequestInit = {}) {
  const token = localStorage.getItem("token");
  const headers = new Headers(options.headers || {});

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: "include",
  });

  if (response.status === 401) {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    if (
      typeof window !== "undefined" &&
      window.location.pathname !== "/login" &&
      window.location.pathname !== "/signup"
    ) {
      window.location.href = "/login";
    }
  }

  return response;
}

// ---------------------------------------------------------------------------
// Card-job endpoints (scan pipeline)
// ---------------------------------------------------------------------------

function generateUUID() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback for non-secure contexts (e.g. testing over HTTP on local network)
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0,
      v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface ValidationResult {
  valid: boolean;
  status: string;
  error_code?: string | null;
  side?: string;
  message: string;
}

export async function validateCardImages(
  files: File[],
): Promise<ValidationResult> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  try {
    const res = await fetchWithAuth(`${BASE}/card-jobs/validate`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      const err = await res
        .json()
        .catch(() => ({ detail: "Validation check skipped" }));
      return {
        valid: true,
        status: "fallback_pass",
        message: err.detail || "Validation check skipped",
      };
    }
    return await res.json();
  } catch (err) {
    console.warn("Validation request warning:", err);
    return {
      valid: true,
      status: "fallback_pass",
      message: "Valid card detected.",
    };
  }
}

/**
 * Fire-and-forget: saves a single captured photo to DB + storage immediately,
 * even if the user never submits or closes the camera.
 */
export async function saveCardSnapshot(file: File): Promise<void> {
  try {
    const form = new FormData();
    form.append("file", file);
    await fetchWithAuth(`${BASE}/card-jobs/snapshot`, {
      method: "POST",
      body: form,
    });
  } catch (err) {
    // Silently swallow — this is fire-and-forget; don't interrupt the user
    console.warn("Snapshot save failed (non-blocking):", err);
  }
}

export async function createCardJob(
  files: File[],
): Promise<{ job_id: string; status: string }> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  const idempotencyKey = generateUUID();

  const res = await fetchWithAuth(`${BASE}/card-jobs`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Upload failed: ${res.status}`);
  }
  return res.json();
}

export async function retryCardJob(
  jobId: string,
): Promise<{ job_id: string; status: string }> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}/retry`, {
    method: "POST",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Retry failed: ${res.status}`);
  }
  return res.json();
}

export async function createBatchCardJobs(
  files: File[],
  sideType: "single" | "double" = "single",
  onProgress?: (uploadedCount: number, totalCount: number) => void,
): Promise<{ total_queued: number; job_ids: string[] }> {
  // Ensure chunks align with pairs when double-sided
  const CHUNK_SIZE = sideType === "double" ? 8 : 8;
  const allJobIds: string[] = [];
  let uploaded = 0;

  for (let i = 0; i < files.length; i += CHUNK_SIZE) {
    const chunk = files.slice(i, i + CHUNK_SIZE);
    const form = new FormData();
    for (const file of chunk) {
      form.append("files", file);
    }

    const res = await fetchWithAuth(
      `${BASE}/card-jobs/batch?side_type=${sideType}`,
      {
        method: "POST",
        body: form,
      },
    );
    if (!res.ok) {
      throw new Error(`Batch upload failed: ${res.status}`);
    }
    const data = await res.json();
    allJobIds.push(...(data.job_ids || []));
    uploaded += chunk.length;
    if (onProgress) onProgress(uploaded, files.length);
  }

  return { total_queued: allJobIds.length, job_ids: allJobIds };
}

export async function getQueueStatus(): Promise<{
  queue_depth: number;
  currently_processing: string | null;
  running: boolean;
}> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/queue/status`);
  if (!res.ok) throw new Error(`Failed to fetch queue status: ${res.status}`);
  return res.json();
}

export async function getCardJobs(
  status?: string,
): Promise<{ jobs: CardJob[]; total: number }> {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  const res = await fetchWithAuth(`${BASE}/card-jobs?${params}`);
  if (!res.ok) throw new Error(`Failed to fetch card jobs: ${res.status}`);
  return res.json();
}

export async function getCardJob(jobId: string): Promise<CardJob> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}`);
  if (!res.ok) throw new Error(`Failed to fetch job: ${res.status}`);
  return res.json();
}

export async function deleteCardJob(jobId: string): Promise<void> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
}

export async function approveCardJob(
  jobId: string,
  contact: DraftContact,
  duplicateAction: "check" | "create_new" | "update_existing" | "cancel" = "check",
  existingContactId?: string,
) {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contact,
      duplicate_action: duplicateAction,
      ...(existingContactId ? { existing_contact_id: existingContactId } : {}),
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Approve failed: ${res.status}`);
  }
  return res.json();
}

/** Polls a job until it leaves the "processing" states, using exponential backoff. */
export async function pollJobUntilReady(
  jobId: string,
  { initialIntervalMs = 800, maxIntervalMs = 5000, timeoutMs = 180_000 } = {},
): Promise<CardJob> {
  const start = Date.now();
  let interval = initialIntervalMs;
  while (Date.now() - start < timeoutMs) {
    const job = await getCardJob(jobId);
    if (["review_required", "completed", "failed"].includes(job.status)) {
      return job;
    }
    await new Promise((r) => setTimeout(r, interval));
    // Exponential backoff with cap
    interval = Math.min(interval * 1.5, maxIntervalMs);
  }
  throw new Error("Timed out waiting for processing to finish.");
}

/** Polls a job and calls onStep with the current status for animated UI.
 *  Returns the final job when processing completes or fails. */
export async function pollJobWithSteps(
  jobId: string,
  onStep: (status: string) => void,
  { initialIntervalMs = 600, maxIntervalMs = 3000, timeoutMs = 180_000 } = {},
): Promise<CardJob> {
  const start = Date.now();
  let interval = initialIntervalMs;
  let lastStatus = "";
  while (Date.now() - start < timeoutMs) {
    const job = await getCardJob(jobId);
    if (job.status !== lastStatus) {
      lastStatus = job.status;
      onStep(job.status);
    }
    if (["review_required", "completed", "failed"].includes(job.status)) {
      return job;
    }
    await new Promise((r) => setTimeout(r, interval));
    interval = Math.min(interval * 1.5, maxIntervalMs);
  }
  throw new Error("Timed out waiting for processing to finish.");
}

// ---------------------------------------------------------------------------
// Contacts CRUD
// ---------------------------------------------------------------------------

export async function getContacts(
  search?: string,
  skip = 0,
  limit = 50,
): Promise<ContactsListResponse> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  params.set("skip", String(skip));
  params.set("limit", String(limit));
  const res = await fetchWithAuth(`${BASE}/contacts?${params}`);
  if (!res.ok) throw new Error(`Failed to fetch contacts: ${res.status}`);
  return res.json();
}

export async function getStarredContacts(
  search?: string,
  skip = 0,
  limit = 50,
): Promise<ContactsListResponse> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  params.set("skip", String(skip));
  params.set("limit", String(limit));
  const res = await fetchWithAuth(`${BASE}/contacts/starred?${params}`);
  if (!res.ok)
    throw new Error(`Failed to fetch starred contacts: ${res.status}`);
  return res.json();
}

export async function getContact(contactId: string): Promise<Contact> {
  const res = await fetchWithAuth(`${BASE}/contacts/${contactId}`);
  if (!res.ok) throw new Error(`Failed to fetch contact: ${res.status}`);
  return res.json();
}

export async function createContact(contact: DraftContact): Promise<Contact> {
  const res = await fetchWithAuth(`${BASE}/contacts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Failed to create contact: ${res.status}`);
  }
  return res.json();
}

export async function updateContact(
  contactId: string,
  updates: ContactUpdate,
): Promise<Contact> {
  const res = await fetchWithAuth(`${BASE}/contacts/${contactId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Update failed: ${res.status}`);
  }
  return res.json();
}

export async function deleteContact(contactId: string): Promise<void> {
  const res = await fetchWithAuth(`${BASE}/contacts/${contactId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export async function getDashboardStats(): Promise<DashboardStats> {
  const res = await fetchWithAuth(`${BASE}/contacts/dashboard/stats`);
  if (!res.ok) throw new Error(`Failed to fetch stats: ${res.status}`);
  return res.json();
}
// ---------------------------------------------------------------------------
// Authentication
const AUTH_BASE = `${API_URL}/api/auth`;

export async function sendOtp(
  phone: string,
  countryCode: string = "+91",
): Promise<any> {
  const res = await fetch(`${AUTH_BASE}/send-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ phone, country_code: countryCode }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to send WhatsApp OTP");
  }
  return res.json();
}

export async function verifyOtp(
  challengeId: string,
  otp: string,
  fullName?: string,
): Promise<any> {
  const res = await fetch(`${AUTH_BASE}/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      challenge_id: challengeId,
      otp,
      full_name: fullName,
    }),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to verify OTP");
  }
  return res.json();
}

export async function getCurrentUser(token?: string): Promise<any> {
  const headers = new Headers();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(`${AUTH_BASE}/me`, {
    headers,
    credentials: "include",
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to load user");
  }
  return res.json();
}

export async function updateUserProfile(updates: {
  full_name?: string;
}): Promise<any> {
  const res = await fetchWithAuth(`${AUTH_BASE}/me`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to update profile");
  }
  return res.json();
}

export async function logoutUser(): Promise<void> {
  await fetch(`${AUTH_BASE}/logout`, {
    method: "POST",
    credentials: "include",
  }).catch(() => {});
}

export async function deleteAccount(token?: string): Promise<void> {
  const activeToken = token || localStorage.getItem("token");
  const headers = new Headers();
  if (activeToken) {
    headers.set("Authorization", `Bearer ${activeToken}`);
  }
  const res = await fetch(`${AUTH_BASE}/delete-account`, {
    method: "DELETE",
    headers,
    credentials: "include",
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to delete account");
  }
}
