# Prime Media task-history RLS hardening

The task-history SELECT policy now permits reads only when the authenticated user is the assigned staff member or an administrator. The prior policy only checked that a task existed and could expose other users' task history to any authenticated account.

This is a source migration correction only. It has not been applied to any Supabase project. Re-run local tests and the remote migration dry run before deployment.
