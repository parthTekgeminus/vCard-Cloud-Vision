import type { CardJob, DraftContact, Contact, ContactUpdate, ContactsListResponse, DashboardStats } from "./types";
// Determine API URL based on environment variables or current hostname for maximum flexibility
let API_URL = import.meta.env.VITE_API_URL;
if (!API_URL) {
  const host = window.location.hostname;
  if (host === 'vcard.jsgbiznetwork.com') {
    API_URL = 'https://vcard-api.jsgbiznetwork.com';
  } else if (host === 'test.jsgbiznetwork.com') {
    API_URL = 'https://api-test.jsgbiznetwork.com';
  } else {
    // Local development fallback
    API_URL = `http://${host}:8000`;
  }
}
const BASE = `${API_URL}/api/v1`;

async function fetchWithAuth(url: string, options: RequestInit = {}) {
  const token = localStorage.getItem('token');
  const headers = new Headers(options.headers || {});
  
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  
  const response = await fetch(url, {
    ...options,
    headers,
  });
  
  if (response.status === 401) {
    localStorage.removeItem('token');
    window.location.href = '/login';
  }
  
  return response;
}

// ---------------------------------------------------------------------------
// Card-job endpoints (scan pipeline)
// ---------------------------------------------------------------------------

function generateUUID() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback for non-secure contexts (e.g. testing over HTTP on local network)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

export async function createDraftJob(files: File[]): Promise<{ job_id: string; status: string }> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }

  const res = await fetchWithAuth(`${BASE}/card-jobs/draft`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to create draft job");
  }
  return res.json();
}

export async function startJobScan(jobId: string): Promise<{ job_id: string; status: string }> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}/scan`, {
    method: "POST",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to start job scan");
  }
  return res.json();
}

export async function createCardJob(files: File[]): Promise<{ job_id: string; status: string }> {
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
  if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
  return res.json();
}

export async function getCardJob(jobId: string): Promise<CardJob> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}`);
  if (!res.ok) throw new Error(`Failed to fetch job: ${res.status}`);
  return res.json();
}

export async function getActiveJobs(): Promise<CardJob[]> {
  const res = await fetchWithAuth(`${BASE}/card-jobs/active`);
  if (!res.ok) throw new Error(`Failed to fetch active jobs: ${res.status}`);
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
  duplicateAction: "create_new" | "update_existing" | "cancel" = "create_new"
) {
  const res = await fetchWithAuth(`${BASE}/card-jobs/${jobId}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact, duplicate_action: duplicateAction }),
  });
  if (!res.ok) throw new Error(`Approve failed: ${res.status}`);
  return res.json();
}

/** Polls a job until it leaves the "processing" states, using exponential backoff. */
export async function pollJobUntilReady(
  jobId: string,
  { initialIntervalMs = 800, maxIntervalMs = 5000, timeoutMs = 60000 } = {}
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
  { initialIntervalMs = 600, maxIntervalMs = 3000, timeoutMs = 60000 } = {}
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
  limit = 50
): Promise<ContactsListResponse> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  params.set("skip", String(skip));
  params.set("limit", String(limit));
  const res = await fetchWithAuth(`${BASE}/contacts?${params}`);
  if (!res.ok) throw new Error(`Failed to fetch contacts: ${res.status}`);
  return res.json();
}

export async function getContact(contactId: string): Promise<Contact> {
  const res = await fetchWithAuth(`${BASE}/contacts/${contactId}`);
  if (!res.ok) throw new Error(`Failed to fetch contact: ${res.status}`);
  return res.json();
}

export async function updateContact(
  contactId: string,
  updates: ContactUpdate
): Promise<Contact> {
  const res = await fetchWithAuth(`${BASE}/contacts/${contactId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(`Update failed: ${res.status}`);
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

export async function login(credentials: any): Promise<any> {
  const form = new URLSearchParams();
  form.append("username", credentials.email);
  form.append("password", credentials.password);
  
  const res = await fetch(`${AUTH_BASE}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Login failed");
  }
  return res.json();
}

export async function signup(credentials: any): Promise<any> {
  const res = await fetch(`${AUTH_BASE}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Signup failed");
  }
  return res.json();
}

export async function getCurrentUser(token: string): Promise<any> {
  const res = await fetch(`${AUTH_BASE}/me`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to load user");
  }
  return res.json();
}

export async function updatePassword(data: any): Promise<any> {
  const res = await fetchWithAuth(`${AUTH_BASE}/update-password`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to update password");
  }
  return res.json();
}

export async function deleteAccount(token: string): Promise<void> {
  const res = await fetch(`${AUTH_BASE}/delete-account`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.detail || "Failed to delete account");
  }
}



