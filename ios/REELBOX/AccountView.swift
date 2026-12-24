import SwiftUI

struct AccountView: View {
    @EnvironmentObject private var library: Library
    @State private var credentials = Keychain.load() ?? Credentials()
    @State private var status = ""
    @State private var busy = false

    private var complete: Bool {
        !credentials.username.isEmpty && !credentials.password.isEmpty
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("HDRezka") {
                    TextField("Адрес", text: $credentials.domain).keyboardType(.URL)
                    TextField("Email или логин", text: $credentials.username).textContentType(.username)
                    SecureField("Пароль", text: $credentials.password).textContentType(.password)
                }
                Section {
                    Button("Сохранить и обновить") { sync() }.disabled(!complete || busy)
                    Button("Выйти", role: .destructive) {
                        Keychain.save(nil)
                        credentials = Credentials()
                        status = "Вы вышли."
                    }
                    if !status.isEmpty { Text(status).font(.footnote).foregroundStyle(.secondary) }
                }
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("Аккаунт")
        }
    }

    private func sync() {
        Keychain.save(credentials)
        busy = true
        status = "Обновляем…"
        Task {
            do {
                try await library.sync()
                status = "Загружено фильмов: \(library.movies.count)."
            } catch {
                status = error.localizedDescription
            }
            busy = false
        }
    }
}
