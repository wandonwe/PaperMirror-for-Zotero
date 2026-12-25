// iOS settings (2026-12-25): the services to choose from, in three groups.
import SwiftUI

struct ProviderPicker: View {
    @Binding var draft: EngineDraft
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            ForEach(ProviderGroup.allCases, id: \.self) { group in
                Section {
                    ForEach(Providers.all.filter { $0.group == group }) { row($0) }
                } header: { Text(group.name) }
            }
        }
        .navigationTitle("服务商")
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("providerPicker")
    }

    private func row(_ o: ProviderOption) -> some View {
        let chosen = draft.provider == o.id
        return Button {
            draft.provider = o.id
            dismiss()
        } label: {
            HStack(spacing: 10) {
                ProviderIcon(id: o.id)
                Text(verbatim: o.name).foregroundStyle(Color.primary)
                Spacer(minLength: 8)
                if draft.isConfigured(o) {
                    Text("已配置")
                        .font(.caption)
                        .foregroundStyle(Color.secondary) // grey itself: in a button, .secondary is a paler accent
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Color(.tertiarySystemFill), in: Capsule())
                }
                // Always there, so the capsules stand in one line.
                Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accentColor).opacity(chosen ? 1 : 0).accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(chosen ? [.isSelected] : [])
        .accessibilityIdentifier("provider-\(o.id)")
    }
}
