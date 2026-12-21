# Architecture

META combines a React/Vite web client and Capacitor Android shell with an Express backend. Firestore stores selected cloud chats and memories. MCP supports memory, file and PostgreSQL storage. The checked-in Render free configuration does not establish durable deployment storage.

The PostgreSQL MCP backend uses versioned snapshots to reject stale writers. The owner-session backend is opt-in and experimental. The existing web client still uses the legacy API key connection. The automation tick computes candidates; it does not establish autonomous execution. Orion budget tracking remains in memory.

The authoritative boundaries and remaining integration work are in [FOUNDATION_MATRIX.md](FOUNDATION_MATRIX.md), [SECURITY_AUDIT.md](SECURITY_AUDIT.md), and [OWNER_SESSIONS_STAGING.md](OWNER_SESSIONS_STAGING.md). Verify runtime callers and storage configuration before treating a helper or template as an integrated feature.
