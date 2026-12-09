# Security Baseline

Check these on any change. This is a floor, not a security audit. A finding takes its axis by the
rule in [defect search](defect-search.md).

- **Untrusted input reaching a sink.** A value from outside reaches a query, shell command, file
  path, fetched URL, markup, template or deserializer without being passed as data, encoded for
  that sink or checked against what is allowed.
- **Authorization.** Each new or changed entry point checks, where the caller cannot bypass it,
  that this caller may do this action on this object. Being signed in is not enough.
- **Secrets.** No real credential, key or token in code, configuration or test data. None, and no
  personal data, in a log, error message or response.
- **Unsafe defaults.** With nothing configured, nothing is open: no access without a check, no
  verification turned off, no debug surface on, no permission wider than needed. A check that
  fails refuses.
- **New dependencies.** It is needed, it is the intended package from a maintained source, its
  version is fixed the way the project fixes versions, and what it can reach is acceptable.
