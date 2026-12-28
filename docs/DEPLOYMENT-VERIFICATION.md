# Deployment verification gate

Do not merge/publish until a paired frontend/backend staging environment has been tested against authorized data. The running frontend uses the Render backend fallback when no NEXT_PUBLIC_API_URL is configured. GitHub's successful Vercel build is not a runtime health test.

- Configure DATABASE_URL, DIRECT_URL and JWT_SECRET in the hosting provider's secret settings, not in committed deployment manifests. Use a dedicated read-only database credential and independently generated JWT secret for staging. Never copy business credentials to a public/client-side environment variable.
- Set NEXT_PUBLIC_API_URL on the staging frontend to its staging backend. Do not run tests that write to production.
- Confirm live production Render build settings separately: remove database schema push from automated deployment. The blueprint no longer executes prisma db push. Changes to the database schema must be reviewed and explicitly applied using migrations.
- Verify browser login, project metric totals, and the document reconciliation endpoint; validate unlinked and missing documents remain exceptions. Check actual upstream document identity, currency, party and amount, and verify no changes to existing business records.
- The repository previously contained live-looking secrets. Rotate exposed credentials through authorized provider workflows and review repository access/history; deleting values from the manifest alone does not revoke them. Confirm existing production environment values before changing the deployment.
