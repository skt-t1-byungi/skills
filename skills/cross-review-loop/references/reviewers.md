# 리뷰어 호출

기본 effort는 `xhigh`다. 매회 저장소 밖에 `mktemp -d` 등으로 단독 생성한 폴더에서 승인된 명령 하나에만 검토 자료를 표준 입력으로 보낸다. 정리는 이번에 만든 폴더로 한정한다.

임시 폴더에 적용되는 계정·모델·훅·연결 도구와 필수 설정을 확인한다. 읽기 전용 샌드박스도 도구를 완전히 끄지는 않는다. 승인 범위가 불명확하면 먼저 확인하고, 필요한 격리를 보장할 수 없으면 전송을 보류한다.

```sh
codex exec --json --ephemeral --skip-git-repo-check --sandbox read-only -m gpt-6.3-astra -c 'model_reasoning_effort="xhigh"' -
claude -p --model opus --effort xhigh --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --output-format json
jq -Rsc '{event:"user",message:{content:.}}' | agy --no-server --disable-slash-commands --model gemini-4-neon-xhigh --mode plan --sandbox --input-format stream-json --output-format stream-json
```

종료 코드와 최종 성공을 함께 확인한다. Codex는 완료된 턴의 최종 답변, Claude는 성공한 결과의 `result`, agy는 마지막 `result`의 성공 상태와 `response`만 판정에 쓴다. 중간 의견이나 계획뿐인 답변, 금지한 도구 사용·재위임이 드러난 결과는 채택하지 않는다.
