# Cloudflare for agents

Agents get a Cloudflare account of their own, separate from Jean-Luc's personal one.
The account is the wall, as the sandbox project is in [`../gcp`](../gcp/README.md):
API tokens can't be limited to one Pages project, only to an account.

**Never add a payment method to this account.** It is what caps the cost at $0. On the
free plan Pages serves static files without limit, and Workers, KV and D1 return errors
once the daily free amount is used up. With a card there is no full cap: spending limits
cover only Workers and Durable Objects, and budget alerts only send email. R2 and domain
registration need a card, so they don't belong here.

## Running

On `server`, where `tofu`, `wrangler` and `with-cloudflare` are on the PATH:

```sh
cd infra/cloudflare
tofu init
with-cloudflare tofu plan
with-cloudflare tofu apply
```

State is in the GCP sandbox's private bucket, at
`gs://agent-sandbox-jeanlucthumm-tfstate/cloudflare`. Sessions already have the
credentials for it.

To upload a built site:

```sh
with-cloudflare wrangler pages deploy <dir> --project-name jeanlucthumm-notes --branch main
```

Any other `--branch` makes a preview at its own URL. Previews are public but not indexed.

## Credentials

`with-cloudflare` (`nix/autoimport/modules/cloudflare.nix`) reads the item `cloudflare`
in the "Server" 1Password vault: `credential` is the API token, `username` the account
ID. After replacing the token, run `get-key --fresh cloudflare >/dev/null`.

The token is account-owned, made by hand in the dashboard, with Edit on Cloudflare Pages,
Workers Scripts, Workers KV Storage and D1. Never give it:

- **Billing**: can change subscriptions.
- **Account Settings**: can add members to the account. Terraform needs it for Web
  Analytics, so turn that on in the dashboard instead.
- **Account API Tokens**: can make more tokens.
