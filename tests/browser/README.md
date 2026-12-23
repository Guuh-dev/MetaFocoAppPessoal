# Synthetic IndexedDB browser check

Run `node tests/browser/run-chat-outbox.mjs` from the repository root, then open
`http://127.0.0.1:4179/` in a browser. `OUTBOX_BROWSER_PASS` means the assertions
completed; a failure includes an error. Stop the server with Ctrl+C. The test uses a
random database name and synthetic data, and requests deletion after closing it.

It checks competing revisions across two connections, rollback on a duplicate
operation ID, guarded legacy import, account isolation, reopening the database,
and account-bound acknowledgement. It does not prove process-crash recovery,
quota handling, actual localStorage migration, synchronization or React integration.
