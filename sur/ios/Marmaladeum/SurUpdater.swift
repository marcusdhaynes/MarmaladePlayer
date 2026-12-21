// SUR schema-2 iOS/iPadOS. UNCOMPILED (no Xcode). CryptoKit P256 DER.
// APPLE 2.5.2: this shell ships the full app; SUR on iOS may update CONTENT and
// presentation within the reviewed app's purpose only. It must NOT download code
// that adds/changes features. Ship configuration for App Store: interface/logic
// kinds DISABLED (contentOnly=true) until Apple review strategy is approved by
// Marcus; full silent code updates as on Android are NOT App-Store compliant.
import Foundation; import CryptoKit
struct SurUpdater {
 static let url=URL(string:"https://marcusdhaynes.github.io/MarmaladePlayer/sur/stable.json")!
 static let pin="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEA0fCB3qZud+CflzAu+VH17+TOp1UrrFOyNGmkoZ/ItM9VtG+VlQ0r2mcIgtsjUJslwfSAM+UXjkCVZmDCjR/wA=="
 static let contentOnly=true // 2.5.2 gate - do not flip without review decision
 let root:URL
 func verify(manifest:[String:Any])->Bool{
   guard let sig=manifest["signature"] as? [String:Any],
     sig["algorithm"] as? String=="ecdsa-p256-sha256",
     sig["keyId"] as? String=="somniel-sur-2026-1",
     let v=sig["value"] as? String, let der=Data(base64Encoded:v),
     let spki=Data(base64Encoded:Self.pin),
     let key=try? P256.Signing.PublicKey(derRepresentation:spki),
     let signature=try? P256.Signing.ECDSASignature(derRepresentation:der)
   else { return false }
   var copy=manifest; copy.removeValue(forKey:"signature")
   guard let payload=SurCanonical.encode(copy) else { return false }
   return key.isValidSignature(signature, for: payload) }
 // check(): 6h throttle + ETag (URLSession), validate schema2, reject any file
 // kind != "content" when contentOnly, delta download to objects/<sha256>,
 // SHA256 verify, stage slot + .complete last, provisional, health/rollback.
 // State in UserDefaults (installId, buildNumber, etag, backoffUntil, quarantine).
 // Full port mirrors shared/engine.mjs; CI (macos runner, unsigned) is first compile.
}
enum SurCanonical {
 static func encode(_ v:Any)->Data? { str(v)?.data(using:.utf8) }
 static func str(_ v:Any)->String? {
  if v is NSNull { return "null" }
  if let n=v as? NSNumber {
    if CFGetTypeID(n)==CFBooleanGetTypeID() { return n.boolValue ? "true" : "false" }
    let d=n.doubleValue; guard d==d.rounded(), abs(d)<9007199254740992 else { return nil }
    return String(n.int64Value) }
  if let s=v as? String {
    var o="\""
    for c in s.unicodeScalars { switch c {
      case "\"": o+="\\\""
      case "\\": o+="\\\\"
      case "\u{8}": o+="\\b"
      case "\u{c}": o+="\\f"
      case "\n": o+="\\n"
      case "\r": o+="\\r"
      case "\t": o+="\\t"
      default: o += c.value<0x20 ? String(format:"\\u%04x",c.value) : String(c) } }
    return o+"\"" }
  if let a=v as? [Any] { let x=a.compactMap(str); return x.count==a.count ? "["+x.joined(separator:",")+"]" : nil }
  if let m=v as? [String:Any] {
    var x:[String]=[]
    for k in m.keys.sorted() { guard let a=str(k), let b=str(m[k]!) else { return nil }; x.append(a+":"+b) }
    return "{"+x.joined(separator:",")+"}" }
  return nil } }
