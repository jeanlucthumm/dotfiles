# Run by agents, through `with-cloudflare` (see README.md), which supplies the
# API token and the account ID.
#
# There is no bootstrap root as in ../gcp. The account and its token are made
# by hand: a token created here would land in state in plain text.

terraform {
  required_version = ">= 1.8"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
  }
  # The GCP sandbox's private bucket. R2 would need a card on the account.
  backend "gcs" {
    bucket = "agent-sandbox-jeanlucthumm-tfstate"
    prefix = "cloudflare"
  }
}

provider "cloudflare" {}

variable "account_id" {
  description = "The agents' Cloudflare account. Set by with-cloudflare."
  type        = string
}

# The public blog. Pages rather than Workers, which Cloudflare recommends for
# new sites: a Workers custom domain needs the domain's DNS on Cloudflare, and
# jeanlucthumm.com stays at Namecheap.
#
# No `source` block: the server builds the site and uploads it.
resource "cloudflare_pages_project" "notes" {
  account_id        = var.account_id
  name              = "jeanlucthumm-notes"
  production_branch = "main"
}

# Goes active once Namecheap has a CNAME from `notes` to the target below.
# Apply this before adding the record; the other order serves a 522.
resource "cloudflare_pages_domain" "notes" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.notes.name
  name         = "notes.jeanlucthumm.com"
}

output "notes_cname_target" {
  value = cloudflare_pages_project.notes.subdomain
}
