// Mirrors backend/app/models.py — keep these in sync by hand for now.
// (Once the API stabilizes, generate this from the FastAPI OpenAPI schema instead.)

export type ConfidenceLevel = "high" | "medium" | "low";

export interface BoundingBox {
  vertices: [number, number][];
  confidence: number;
  type: "text" | "logo";
}

export interface FieldMeta {
  confidence: number;
  level: ConfidenceLevel;
  source: "deterministic" | "llm" | "user";
}

export interface Person extends FieldMeta {
  display_name: string | null;
  given_name: string | null;
  middle_name: string | null;
  family_name: string | null;
  honorific: string | null;
  suffix: string | null;
}

export interface Organization extends FieldMeta {
  name: string | null;
  department: string | null;
  job_title: string | null;
}

export interface Phone extends FieldMeta {
  raw: string;
  normalized: string | null;
  label: string | null;
}

export interface Email extends FieldMeta {
  value: string;
  label: string | null;
}

export interface Website extends FieldMeta {
  raw: string;
  normalized: string | null;
}

export interface Address extends FieldMeta {
  label: string | null;
  display_lines: string[];
  locality: string | null;
  region: string | null;
  postal_code: string | null;
  country: string | null;
}

export interface ExtraField extends FieldMeta {
  value: string;
}

export interface DraftContact {
  person: Person;
  organization: Organization;
  phones: Phone[];
  emails: Email[];
  websites: Website[];
  addresses: Address[];
  extra_fields: Record<string, ExtraField>;
  logo_url?: string;
  logo_storage_key?: string;
  is_starred?: boolean;
  source: {
    raw_ocr_text?: string;
    front_image_url?: string;
    front_image_storage_key?: string;
    back_image_url?: string;
    back_image_storage_key?: string;
    bounding_boxes?: BoundingBox[];
    back_bounding_boxes?: BoundingBox[];
  };
  processing: Record<string, unknown>;
}


export type JobStatus =
  | "queued"
  | "draft"
  | "uploaded"
  | "quality_check"
  | "cropping"
  | "ocr_processing"
  | "extracting"
  | "review_required"
  | "completed"
  | "failed";

export interface WarningSuggestion {
  action: "swap_person_company" | "move_to_extra" | "replace_value" | "remove_field";
  label: string;
  target_field?: string | null;
  value?: string | null;
}

export interface Warning {
  code: string;
  field: string;
  message?: string;
  severity?: "error" | "warning";
  suggestion?: WarningSuggestion | null;
}

export interface CardJob {
  job_id: string;
  status: JobStatus;
  draft_contact: DraftContact | null;
  warnings: Warning[];
  error: string | null;
}

// New types for contacts & dashboard

export interface Contact extends DraftContact {
  contact_id: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface ContactUpdate {
  person?: Person;
  organization?: Organization;
  phones?: Phone[];
  emails?: Email[];
  websites?: Website[];
  addresses?: Address[];
  extra_fields?: Record<string, ExtraField>;
  is_starred?: boolean;
}

export interface DashboardStats {
  total_contacts?: number;
  total_scans?: number;
  scans_today?: number;
  review_required_count?: number;
  failed_count?: number;
  queued_count?: number;
  pending_count?: number;
  pending_jobs?: CardJob[];
  recent_contacts?: Contact[];
}

export interface ContactsListResponse {
  contacts: Contact[];
  total: number;
  skip: number;
  limit: number;
}



export interface User {
  id: string;
  phone?: string;
  full_name?: string;
  is_verified?: boolean;
}

export interface SendOtpResponse {
  success: boolean;
  message: string;
  data: {
    challenge_id: string;
    phone: string;
    is_dev?: boolean;
    dev_otp?: string;
  };
}

export interface VerifyOtpResponse {
  success: boolean;
  message: string;
  access_token: string;
  token_type: string;
  user: User;
  is_new_user: boolean;
}

