# Migration review candidates — NOT DEPLOYABLE

This directory contains candidate SQL files collected from earlier Prime Media release folders.
They are deliberately outside `supabase/migrations/`, so the Supabase CLI will not apply them.

Do not move or rename these files into `supabase/migrations/` until:
1. The 10 production-applied migrations missing from this uploaded project are restored exactly.
2. The remote migration history is compared with the restored local history.
3. The two conflicting historical versions (`20261202000900` and `20261202001000`) are resolved against production schema state.
4. Dependencies, existing objects, RLS policies, grants, triggers, and function signatures are reviewed.
5. Each intended forward migration is tested against a production-equivalent database backup.

The hash-prefixed filenames preserve distinct candidate contents. They are not valid Supabase migration filenames and must remain quarantined.
