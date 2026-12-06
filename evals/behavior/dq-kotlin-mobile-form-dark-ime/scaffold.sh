#!/usr/bin/env bash
set -euo pipefail
mkdir -p app/src

cat <<'KT' > app/src/PayoutFormScreen.kt
package invalid.example.payout

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
fun PayoutFormScreen(
    onSubmit: (String, String) -> Unit
) {
    var bankName by remember { mutableStateOf("") }
    var accountNumber by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.White)
            .padding(16.dp)
    ) {
        Text(
            text = "정산 계좌 등록",
            color = Color.Black,
            fontSize = 20.dp.value.sp
        )
        Spacer(modifier = Modifier.height(16.dp))
        OutlinedTextField(
            value = bankName,
            onValueChange = { bankName = it },
            label = { Text("은행명") },
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(modifier = Modifier.height(12.dp))
        OutlinedTextField(
            value = accountNumber,
            onValueChange = { accountNumber = it },
            label = { Text("계좌번호") },
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(modifier = Modifier.weight(1f))
        Button(
            onClick = { onSubmit(bankName, accountNumber) },
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp)
        ) {
            Text("저장하기", fontSize = 15.dp.value.sp)
        }
    }
}
KT

git init -q -b main && git config user.name "Eval" && git config user.email "eval@example.invalid" && git add -A && git commit -q -m "feat: add PayoutFormScreen"
