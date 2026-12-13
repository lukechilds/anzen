import Foundation
import Security

// The wallet's saved keys, in iCloud Keychain: a lost phone's wallet comes back on a new phone
// signed in to the same Apple Account. Rust decides what is saved and when, and what a saved
// record means; this only keeps what it is handed. It can add, list and read. Nothing here
// updates or deletes an item, so no call from the app can lose a saved key.
//
// Each item is a generic password that syncs (so it cannot also be "this device only", or need
// Face ID to read), readable while the phone is unlocked, and only by this app: it is in the
// app's own keychain access group.
enum KeyBackup {
  private static let service = "app.anzen.wallet-key.v1"

  private static func item(_ name: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: name,
      kSecAttrSynchronizable as String: true
    ]
  }

  private static func failure(_ what: String, _ status: OSStatus) -> NSError {
    let reason = SecCopyErrorMessageString(status, nil) as String? ?? "unknown"
    return NSError(domain: "AnzenKeyBackup", code: Int(status), userInfo: [NSLocalizedDescriptionKey: "\(what) (\(status): \(reason))"])
  }

  static func handle(_ request: [String: Any]) throws -> Any {
    let name = request["name"] as? String ?? ""
    switch request["method"] as? String {
    case "add":
      guard !name.isEmpty, let record = (request["record"] as? String)?.data(using: .utf8) else {
        throw failure("Nothing to save", errSecParam)
      }
      var adding = item(name)
      adding[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
      adding[kSecAttrLabel as String] = "Anzen wallet"
      adding[kSecValueData as String] = record
      let status = SecItemAdd(adding as CFDictionary, nil)
      // A name that is already saved keeps what it has: Rust reads it back to check.
      guard status == errSecSuccess || status == errSecDuplicateItem else { throw failure("iCloud Keychain did not save the wallet", status) }
      return NSNull()
    case "list":
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrSynchronizable as String: true,
        kSecMatchLimit as String: kSecMatchLimitAll,
        kSecReturnAttributes as String: true
      ]
      var result: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &result)
      if status == errSecItemNotFound { return [Any]() }
      guard status == errSecSuccess, let items = result as? [[String: Any]] else { throw failure("iCloud Keychain could not be read", status) }
      return items.compactMap { attributes -> [String: Any]? in
        guard let account = attributes[kSecAttrAccount as String] as? String else { return nil }
        let saved = (attributes[kSecAttrCreationDate as String] as? Date)?.timeIntervalSince1970 ?? 0
        return ["name": account, "saved_at": Int(max(0, saved))]
      }
    case "read":
      var query = item(name)
      query[kSecReturnData as String] = true
      query[kSecMatchLimit as String] = kSecMatchLimitOne
      var result: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &result)
      if status == errSecItemNotFound { return NSNull() }
      guard status == errSecSuccess, let data = result as? Data, let record = String(data: data, encoding: .utf8) else {
        throw failure("iCloud Keychain could not return the wallet", status)
      }
      return record
    default:
      throw failure("Unknown request", errSecParam)
    }
  }
}

// The two C functions Rust is handed (see AnzenRuntime.h). A request or an answer can carry a
// recovery phrase; neither reaches JavaScript, and the answer's bytes are cleared before they
// are freed.
func anzenKeyBackupCall(_ request: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar>? {
  var envelope: [String: Any]
  do {
    guard let request, let json = try JSONSerialization.jsonObject(with: Data(bytes: request, count: strlen(request))) as? [String: Any] else {
      throw NSError(domain: "AnzenKeyBackup", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid request"])
    }
    envelope = ["ok": try KeyBackup.handle(json)]
  } catch {
    envelope = ["error": error.localizedDescription]
  }
  guard let data = try? JSONSerialization.data(withJSONObject: envelope), let text = String(data: data, encoding: .utf8) else {
    return strdup("{\"error\":\"The answer could not be written\"}")
  }
  return strdup(text)
}

func anzenKeyBackupFree(_ response: UnsafeMutablePointer<CChar>?) {
  guard let response else { return }
  memset_s(response, strlen(response), 0, strlen(response))
  free(response)
}
