import SwiftUI

struct AccountView: View {
    @EnvironmentObject private var library: Library
    @State private var credentials = Keychain.load() ?? Credentials()
    @State private var status = ""
    @State private var busy = false

    private var complete: Bool {
        !credentials.username.isEmpty && !credentials.password.isEmpty && !credentials.accessKey.isEmpty
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("HDRezka") {
                    TextField("Address", text: $credentials.domain).keyboardType(.URL)
                    TextField("Email or username", text: $credentials.username).textContentType(.username)
                    SecureField("Password", text: $credentials.password).textContentType(.password)
                }
                Section("REELBOX") {
                    SecureField("Access key", text: $credentials.accessKey)
                }
                Section {
                    Button("Save and sync") { sync() }.disabled(!complete || busy)
                    Button("Sign out", role: .destructive) {
                        Keychain.save(nil)
                        credentials = Credentials()
                        status = "Signed out."
                    }
                    if !status.isEmpty { Text(status).font(.footnote).foregroundStyle(.secondary) }
                }
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Account")
        }
    }

    private func sync() {
        Keychain.save(credentials)
        busy = true
        status = "Syncing…"
        Task {
            do {
                try await library.sync()
                status = "Loaded \(library.movies.count) titles."
            } catch {
                status = error.localizedDescription
            }
            busy = false
        }
    }
}
