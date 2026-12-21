#!/usr/bin/env python3
"""Fail if built interface embeds a secret. GEMINI_API_KEY must be absent from
CI env (checked in build-bundle.sh); here: private keys, service-role/JWTs,
Telegram bot tokens, and any Google AIza key EXCEPT Firebase web apiKey values
found verbatim in repo source (public identifiers, not secrets)."""
import pathlib,re,sys
iface,repo=pathlib.Path(sys.argv[1]),pathlib.Path(sys.argv[2])
allowed=set()
for p in repo.rglob("*"):
 if p.is_file() and not any(x in p.parts for x in ("node_modules","dist",".git","sur")) and p.suffix in (".ts",".tsx",".js",".jsx",".json",".html"):
  allowed|=set(re.findall(r'apiKey["\']?\s*[:=]\s*["\'](AIza[0-9A-Za-z_\-]{20,})',p.read_text(errors="ignore")))
bad=[]
for p in iface.rglob("*"):
 if not p.is_file(): continue
 t=p.read_text(errors="ignore")
 for k in re.findall(r"AIza[0-9A-Za-z_\-]{20,}",t):
  if k not in allowed: bad.append(f"{p}: non-Firebase Google API key (Gemini?)")
 if "BEGIN PRIVATE KEY" in t or "BEGIN RSA PRIVATE" in t: bad.append(f"{p}: private key")
 if re.search(r"service_role|SUPABASE_SERVICE",t) and re.search(r"eyJ[0-9A-Za-z_\-]{20,}\.",t): bad.append(f"{p}: service-role JWT")
 if re.search(r"\b\d{8,10}:AA[0-9A-Za-z_\-]{30,}\b",t): bad.append(f"{p}: Telegram bot token")
 if re.search(r'GEMINI_API_KEY\s*[:=]\s*["\'][^"\']{8,}',t): bad.append(f"{p}: GEMINI_API_KEY literal")
if bad: print("SECRET SCAN FAILED\n"+"\n".join(sorted(set(bad)))); sys.exit(1)
print(f"SECRET SCAN OK ({len(allowed)} Firebase public apiKey(s) allowlisted from source)")
