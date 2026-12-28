# Going live: what we would need

Costs are rough monthly estimates in GBP from general knowledge, not checked against current price lists. They assume a small operation: a few hundred bookings a year, busiest in May/June and September.

| Need | Suggestion | Per month |
|---|---|---|
| Hosting (with HTTPS) | Cloudflare Workers; a custom domain costs about £10 a year | £0 on the free plan, about £4 on the paid plan |
| Database | Cloudflare D1. Needed before real customers: bookings are currently saved only in the visitor's browser | £0 at our size |
| File storage (only if we add item photos) | Object storage (S3 or R2) | £0–5 |
| Confirmation emails | Transactional email service (Postmark, Resend, SES) on our own domain | £0–15 |
| Reminders | Daily scheduled job on the same server, sending by email; SMS costs extra, about 4p each | £0 email, £10–40 SMS in busy months |
| Payments | Stripe Checkout, so card details never touch our server | No fixed fee; about 1.5% + 20p per UK card (£1.70 on £100), more for international cards |
| Backups | Nightly encrypted copy to separate storage, with a tested restore | £1–5 |
| Data protection | ICO registration fee (about £52 a year for a small business), privacy notice, retention period, a way to handle access and deletion requests | about £5 |

**Total:** roughly £5–30 a month before SMS, card fees and staff time.

## Work needed before real customers

- Payments: take payment through Stripe and mark a booking paid only from Stripe's webhook. Decide the refund and cancellation rules.
- Cancellations: there is no "cancelled" status, so a cancelled booking still uses up its slot.
- Admin: individual logins with two-factor authentication instead of one shared password.
- Abuse: rate limiting and email verification. Today anyone can fill every slot with fake bookings, and checking the email ends in `.ac.uk` does not prove the person is a student.
- Database: replace `public/store.js` with D1. `db-later/` holds an untested D1 worker and schema as a starting point, and the earlier SQLite server for reference. Neither runs as it stands.
- Slot limits: move the capacity check back to the server once there is a database.
- Legal: terms, prohibited items, liability limit. Get advice on insurance for goods we hold; its cost is separate from the table above and could be the largest item.
- Capacity: only collections are limited. Return dates have no slot or limit.
