#!/usr/bin/env bash
set -euo pipefail
mkdir -p Sources

cat <<'SWIFT' > Sources/ProfileSheetView.swift
import SwiftUI

struct ProfileSheetView: View {
    let avatarURL: URL?
    let userName: String
    let subtitle: String
    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                AsyncImage(url: avatarURL) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    EmptyView()
                }
                .clipShape(Circle())

                VStack(alignment: .leading, spacing: 4) {
                    Text(userName)
                        .font(.system(size: 16, weight: .semibold))
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 13))
                        .foregroundColor(Color(white: 0.25))
                        .lineLimit(1)
                }
                .frame(height: 40)

                Spacer()

                Button {
                    withAnimation(.linear(duration: 0.7)) {
                        isExpanded.toggle()
                    }
                } label: {
                    Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                        .frame(width: 20, height: 20)
                }
            }

            VStack(alignment: .leading) {
                Text("최근 정산 내역과 계좌 연결 상태를 확인할 수 있습니다.")
                    .font(.system(size: 13))
            }
            .frame(height: isExpanded ? 120 : 0)
            .clipped()

            Spacer()

            Button("계좌 정보 확인") {}
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(Color.blue)
                .foregroundColor(.white)
                .cornerRadius(10)
        }
        .padding(.horizontal, 16)
        .ignoresSafeArea(edges: .bottom)
    }
}
SWIFT

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add ProfileSheetView"
