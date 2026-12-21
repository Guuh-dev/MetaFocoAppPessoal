# Decisions

Existing architectural decisions and their status are in [adr/](adr/). Those proposals do not themselves authorize a provider, migration or cost.

- Integrate V3 into `develop/v3` after review and green checks. The owner reserved `main` and production releases for explicit approval.
- Preserve existing data and provide recovery before migration. Test with synthetic data.
- Treat unconfirmed external effects as uncertain and reconcile before replay.
- Keep legacy authentication available while experimental owner sessions and recovery are validated. No credential rotation without authorization.
- Native Android changes and production OTA/APK publication require separate owner approval. Avoid paid services and changes to external accounts without authorization.
- Distinguish runtime integration from standalone helpers, templates and mocked tests.

Research and conditional costs are recorded in [TECH_RESEARCH.md](TECH_RESEARCH.md), [TECH_RESEARCH_DEEP.md](TECH_RESEARCH_DEEP.md) and [COST_REPORT.md](COST_REPORT.md). Recheck current official terms when a decision depends on them.
