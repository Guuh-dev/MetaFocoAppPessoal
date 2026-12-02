# Security Specification — META Orion Firestore Rules

## 1. Data Invariants
1. All documents under `/users/{userId}/...` are strictly private to the verified authenticated owner (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. Every document ID (`userId`, `memoryId`, `chatId`, `messageId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. Every `OrionChatMessage` under `/users/{userId}/chats/{chatId}/messages/{messageId}` must reference an existing parent chat document whose `userId == request.auth.uid` and `chatId == chatId`.
4. All `createdAt` and `updatedAt` fields must strictly equal `request.time` on write; `createdAt` and `userId` are immutable after creation.
5. No shadow/ghost fields are allowed (`hasAll` + `hasOnly` on create; `affectedKeys().hasOnly(...)` on update).
6. All `list` queries explicitly validate `resource.data.userId == request.auth.uid` without relying on client filtering and without `get()` lookups.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read** on `/users/u1/memories/m1` -> DENIED.
2. **Unverified email write** (`email_verified: false`) creating `/users/u1/memories/m1` -> DENIED.
3. **Cross-user identity spoofing**: `u2` writing `/users/u1/memories/m1` with `userId: "u1"` -> DENIED.
4. **Payload UID mismatch**: `u1` creating `/users/u1/memories/m1` with `userId: "u2"` -> DENIED.
5. **Shadow/ghost field injection**: `u1` creating memory with extra `isAdmin: true` -> DENIED.
6. **Oversized content poisoning**: `u1` creating memory with `content` of 501+ characters -> DENIED.
7. **Invalid ID poisoning**: `u1` writing `/users/u1/memories/bad$id..!` -> DENIED.
8. **Invalid category enum**: `u1` creating memory with `category: "hacking"` -> DENIED.
9. **Client-forged timestamp**: `u1` creating chat with `createdAt: "2020-01-01"` instead of `request.time` -> DENIED.
10. **Immutable field tampering**: `u1` updating chat and modifying `createdAt` or `userId` -> DENIED.
11. **Orphaned message creation**: `u1` creating `/users/u1/chats/nonexistent/messages/msg1` -> DENIED.
12. **Cross-user list scraping**: `u2` listing `/users/u1/chats` -> DENIED.
