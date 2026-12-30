# ADR 0005: Standard Webhooks signing scheme

- **Status:** Accepted
- **Context:** Receivers need to verify authenticity and reject replays. A well-known scheme eases adoption.
- **Decision:** Follow the Standard Webhooks spec. Headers are `webhook-id`, `webhook-timestamp` and `webhook-signature` (`v1,<base64 HMAC-SHA256 of "id.timestamp.body">`). Secrets are prefixed `whsec_`. On rotation the previous secret stays valid for 24h, so the header can carry two signatures.
- **Consequences:** Receivers can use existing libraries, and our SDK ships a verify helper. The timestamp tolerance is 5 minutes.
