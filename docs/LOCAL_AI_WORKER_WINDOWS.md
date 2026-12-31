# Prime Media — Windows local AI worker setup

This guide installs a laptop worker for the existing Prime Media distributed Ollama queue. The worker runs local inference only; it does not approve, schedule or publish articles.

## Compatibility and deployment gate

- Use this guide only after the current Supabase project has the distributed worker schema and the deployed `prime-media-local-ai-bridge` function.
- The current repository contains the worker migrations and bridge source. Reconcile the remote migration history and verify deployed function versions before changing Supabase. **Do not replay the older 14 December ZIP migrations or run an unconditional `supabase db push`.**
- The Newsroom dashboard must show **Newsroom → Prime Bot → Distributed Ollama laptops**. Registration/list/revocation require a signed-in, active Admin or Subadmin account.
- No service-role key, Supabase account password, or general user access token is stored on the laptop.

## Install on a Windows laptop

1. Install or update the current Prime Media source repository. From PowerShell, enter `scripts\local-ai`.
2. Run `Install-PrimeMediaLocalQwen.ps1`. It checks Node.js 20+, installs Ollama with winget if needed, copies the worker into the per-user LocalAppData folder and downloads the configured model (default `qwen2.5:3b`).
3. In the website, sign in as an active Admin/Subadmin. Open **Newsroom → Prime Bot → Distributed Ollama laptops**, register a descriptive laptop name and save the downloaded `prime-media-worker-credential.json` temporarily.
4. Run `Register-PrimeMediaLocalWorker.ps1` and select that downloaded JSON. The script validates the exact HTTPS Prime Media bridge and a loopback-only Ollama endpoint, then stores the token using Windows DPAPI. Delete the downloaded one-time credential file after import.
5. Run `..\Verify-PrimeMedia-DistributedAI.ps1`. This performs a health check only; it does not claim or modify a queue job.
6. Run `Start-PrimeMediaLocalWorker.ps1` to start processing. Optionally run `Install-PrimeMediaWorkerTask.ps1` from an elevated PowerShell session to register an at-logon task with restart handling.

## Operations and safety

- Each laptop has a separate random token. Supabase stores its SHA-256 hash; the local credential is protected for the current Windows user with DPAPI.
- Revoke a laptop from the signed-in Admin/Subadmin dashboard. A revoked token must stop authenticating.
- The worker checks Ollama before claiming jobs, uses the model requested by each job, sends lease heartbeats and reports failures to the bounded server retry policy.
- Keep Ollama bound to loopback (`127.0.0.1:11434`); do not expose it to the public internet.
- Never commit `worker.json`, `worker-credential.xml`, the downloaded credential JSON, `.env.local`, generated secret SQL or provider keys.
- Local AI output remains private editorial work. Human review, rights checks and database publication gates remain authoritative.

## Troubleshooting

- **Bridge 401/403:** sign in to the dashboard and confirm the laptop is still active; re-register only if the Admin has revoked/replaced it.
- **Ollama unavailable:** start Ollama, confirm `ollama list`, and verify the local API at `http://127.0.0.1:11434/api/tags`.
- **Model missing:** run `ollama pull qwen2.5:3b` or register a model that the worker has installed.
- **No jobs:** this is not proof of a failure. Check the newsroom queue and worker fleet status; do not create test publications in production.
