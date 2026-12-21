#!/usr/bin/env python3
"""Emit redacted CI log tail as a GitHub annotation (logs are 403 unauthenticated).
Never emits credential-shaped strings."""
import pathlib,re,sys
log=pathlib.Path(sys.argv[1]).read_text(errors="ignore")
kind=sys.argv[2] if len(sys.argv)>2 else "error"
for pat in (r"AIza[0-9A-Za-z_\-]{10,}",r"\bsk-(?:proj-)?[A-Za-z0-9_\-]{12,}",r"\b(?:ghp|gho|github_pat)_[A-Za-z0-9_]{12,}",
            r"eyJ[0-9A-Za-z_\-]{10,}\.[0-9A-Za-z_\-]{10,}\.[0-9A-Za-z_\-]{5,}",r"\b\d{8,10}:AA[0-9A-Za-z_\-]{20,}\b",
            r"(?i)((?:api[_-]?key|secret|token|password|authorization)\s*[:=]\s*)[^\s\'\",}]{6,}"):
    log=re.sub(pat, (r"\1<redacted>" if "(" in pat and "api" in pat else "<redacted>"), log)
if kind=="notice":
    lines=[l for l in log.splitlines() if re.search(r"VERIFY|SECRET|secret scan|UNSIGNED|sur-bundle|\.apk|\.ipa|\.zip|files.*raw",l)]
    seg="\n".join(lines)[-3000:] or log[-1000:]
else:
    # Prefer from first hard-error marker if near end, else tail
    errs=[l for l in log.splitlines() if re.search(r'VERIFY FAILED|SECRET|FAIL|Error:|error\[|npm error|Cannot|not found',l)]
    seg=('\n'.join(errs[-25:])+'\n---tail---\n'+log[-1800:])[-3400:]
seg=seg.replace("%","%25").replace("\r","").replace("\n","%0A")
print(f"::{kind}::{seg}")
