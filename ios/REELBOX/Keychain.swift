import Foundation
import Security

struct Credentials: Codable {
    var domain = "https://rezka.fi"
    var username = ""
    var password = ""
    var accessKey = ""
}

/// The sign-in is kept in the iOS Keychain, encrypted by the system.
enum Keychain {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "reelbox",
        kSecAttrAccount as String: "signin",
    ]

    static func load() -> Credentials? {
        var result: AnyObject?
        var search = query
        search[kSecReturnData as String] = true
        guard SecItemCopyMatching(search as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: data)
    }

    static func save(_ credentials: Credentials?) {
        SecItemDelete(query as CFDictionary)
        guard let credentials, let data = try? JSONEncoder().encode(credentials) else { return }
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(item as CFDictionary, nil)
    }
}
