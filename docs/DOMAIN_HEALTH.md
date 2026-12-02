# Marmaladeum domain and room link reliability

`ERR_ECH_FALLBACK_CERTIFICATE_INVALID` is a TLS error before HTML or room handling runs. Chromium defines it as failed ECH decryption together with an invalid certificate for the ECH public name. JavaScript, service workers and room retries cannot fix an initial HTTPS handshake.

The domain health workflow checks the root, a synthetic host URL and a synthetic guest URL over verified HTTPS and Chromium, and logs A, AAAA, HTTPS/SVCB and CNAME records from two public resolvers, plus the Pages settings when available. The synthetic code is not an actual invitation. No account credentials or actual room IDs are sent.

## When the workflow fails

1. Inspect the public DNS snapshots. A/AAAA routing and HTTPS/ECH advertisements must describe the same terminating edge. Check authoritative DNS and any local or split-horizon overrides.
2. In GitHub Pages settings confirm the custom domain, certificate status, and Enforce HTTPS. See https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/troubleshooting-custom-domains-and-github-pages.
3. If the custom domain uses Cloudflare, check proxy consistency and edge certificate status. If intentionally serving GitHub Pages directly, use DNS-only records pointing to the documented GitHub Pages addresses, remove conflicting HTTPS/ECH advertisements, and allow the Pages certificate to provision. Do not make these changes blindly if another service terminates TLS.
4. Confirm HTTPS from the affected browser/network as well as the workflow. A successful conventional TLS test does not prove every ECH configuration works; secure DNS, browser caches and network intermediaries may differ.
5. Never turn off certificate validation, downgrade to HTTP, or remove a custom domain as an automatic recovery.

Expired room links must load the application first, then show the in-app Room Unavailable state with explicit retry or return to the start. Ending a host session clears its URL recovery hint. Genuine host session restoration remains intact.
