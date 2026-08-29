# Walkthrough: Updated Project Documentation (README.md)

## Summary of Changes

The root [README.md](file:///d:/vCard-Cloud-Vision/README.md) has been rewritten with comprehensive, production-grade documentation accurately reflecting all capabilities, architecture, and current features of the **BizScan** project.

### Major Sections Added & Updated:
1. **Overview & Key Features**:
   - Continuous camera snapping & high-volume batch processing (100+ cards).
   - Direct multi-file gallery upload with auto double-sided pairing (`1st & 2nd = Card 1`, `3rd & 4th = Card 2`, etc.).
   - Multilingual OCR in 20+ language scripts (Google Cloud Vision `DOCUMENT_TEXT_DETECTION` & `LOGO_DETECTION`).
   - Groq LLM semantic classification with strict language/script preservation and fuzzy evidence grounding.
   - Dual-sided SVG bounding box verification and confidence scoring.
   - Deduplication resolution engine and RFC-compliant vCard / CSV exports.
   - PWA offline caching with Workbox.

2. **System Architecture & Data Flow**:
   - Complete Mermaid diagram documenting the card ingestion, FIFO background queue, extraction pipeline, review lifecycle, and database persistence.

3. **Technology Stack Table**:
   - Explicit breakdown across Frontend, Backend, OCR & Vision, LLM & Extraction, Database, Storage, and Authentication.

4. **Detailed Directory Structure**:
   - Complete file tree mapping backend routes, schemas, services, repositories, and frontend pages/components.

5. **Quick Start & Setup Instructions**:
   - Step-by-step local setup for Python backend, virtual environment, `.env` template, and FastAPI/Uvicorn startup.
   - Frontend setup with npm and Vite dev server.

6. **API Reference Table**:
   - Complete table of endpoints covering Authentication (`/api/auth/*`), Card Processing (`/api/v1/card-jobs/*`), and Contacts Management (`/api/v1/contacts/*`).

7. **Supported Languages & Writing Systems Table**:
   - Indic (Hindi, Marathi, Sanskrit, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam), Arabic/Urdu, East Asian (Chinese, Japanese, Korean), Cyrillic, and European scripts.

8. **Security & Privacy Standards**:
   - Prompt injection defense, service account isolation, multi-tenant database scoping, and anti-hallucination grounding.
