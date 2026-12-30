# SHADOW 개발 및 기여 안내

[사용자용 시작 안내](README.md#시작하기) · [이슈 목록](https://github.com/parkjooseong/shadow/issues) · [검증 워크플로](.github/workflows/ci.yml)

## 문제 제보

재현 순서, 예상 동작, 실제 동작, 브라우저와 화면 크기를 적어 주세요. 일정 충돌 문제는 가상의 일정 두 개와 준비·이동·회복 시간을 적으면 재현하기 쉽습니다. **실제 일정, 공유 링크, JSON·ICS 원본, DB, 토큰이나 비밀번호는 공개 이슈에 올리지 마세요.**

## 개발 환경

Node.js 24.x와 npm을 사용합니다. `main`에서 작업 브랜치를 만들고 저장소 루트에서 실행하세요.

```sh
npm ci
npm run dev:full
```

브라우저는 [localhost:5173](http://localhost:5173)으로 접속합니다. 기본 API 주소는 `127.0.0.1:8787`입니다. 화면만 다룰 때는 `npm run dev`로도 충분합니다. Windows PowerShell에서 실행 정책 오류가 나면 `npm`과 `npx` 대신 `npm.cmd`와 `npx.cmd`를 사용하세요.

| 경로 | 역할 |
| --- | --- |
| `src/domain/` | 날짜 계산, 그림자, 충돌, 반복 규칙과 입력 검증 |
| `src/app/`, `src/features/` | React 상태, 캘린더와 계정 화면 |
| `src/services/` | 브라우저 저장소, JSON·ICS, 서버 통신 |
| `server/` | Node.js HTTP API, SQLite, 메일, 외부 제공자 연결 |
| `tests/e2e/`, `scripts/` | 브라우저 테스트, 개발 서버와 운영 도구 |

## 검증

관련된 테스트를 먼저 실행합니다. 예를 들어 그림자 배치를 수정했다면 `npm run test -- --run src/features/calendar`로 확인합니다. 전체 검사는 다음 순서로 실행합니다.

```sh
npm run verify
npm run smoke
npm audit --audit-level=moderate
npx playwright install chromium
npm run test:e2e
```

`npm run verify`는 lint, TypeScript, 단위/컴포넌트 테스트, 실제 HTTP/SQLite 및 제공자 프로토콜 테스트, 빌드를 실행합니다. E2E는 별도 포트의 메모리 DB와 Chromium을 사용합니다. 하나의 API 서버가 허용하는 비밀번호 연산 동시성에 맞춰 worker는 4개로 제한합니다. 테스트끼리 같은 포트를 점유하므로 E2E 명령을 동시에 실행하지 마세요.

운영 설정과 빌드를 준비한 뒤 `npm run preflight`로 배포 전 읽기 전용 검사를 실행하세요. HTTPS 주소·콜백 주소 일치·설정 누락·정적 파일·DB 경로/권한을 확인하며 DB를 만들거나 수정하지 않습니다. 메일/외부 연동 미설정은 명시적으로 경고합니다. 실제 TLS 연결, 메일 수신, 제공자 로그인 성공을 대신 검사하지는 않습니다. 운영 서버는 잘못된 설정이나 빌드 누락 시 시작하지 않습니다. Docker에서는 `npm run smoke:container -- --image shadow-calendar:ci`로 격리된 임시 컨테이너의 저장·재시작 복원·보안 설정을 검증할 수 있습니다([배포 안내](docs/deployment.md)).

## 빌드와 배포

```bash
npm run build
npm start
```

`npm start`는 `dist/`와 API를 같은 서버에서 제공합니다. 로컬에서 이 방식으로 접속할 때는 `SHADOW_ORIGIN`/`SHADOW_PUBLIC_URL`을 실제 주소(예: `http://localhost:8787`)와 일치시키세요. 배포 시 HTTPS, 정확한 origin/OAuth 콜백, 영속 DB, 암호화 키를 설정해야 합니다. 로컬 전용 프런트엔드는 정적 배포가 가능하지만 계정/공유/외부 연동에는 Node 서버가 필요합니다. Docker/Compose와 CI는 준비되어 있으며 실제 호스팅 생성·배포·이미지 게시를 자동 실행하지 않습니다.

Windows의 제한된 실행 환경에서 기존 `dist`를 정리하는 단계가 종료될 경우, `npm.cmd run build -- --emptyOutDir false`로 기존 파일 삭제 없이 빌드할 수 있습니다. 이 방법은 이전 해시 파일을 남기므로 배포용 결과물은 새 출력 폴더에서 생성하세요.

외부 API 테스트는 주입한 프로토콜 응답으로 검증합니다. 실제 Google/Microsoft OAuth 등록·동의 및 Apple 앱 전용 암호 연결은 사용자 소유의 테스트 계정으로 별도 검증해야 합니다. 연결 → 생성 → 양방향 수정/삭제 → 동시 수정 충돌 → 만료 토큰 → 연결 해제 순서로 점검하세요. 자동 테스트 통과가 실계정 연결 성공을 의미하지 않습니다.

## 변경 제안

하나의 변경 목적에 집중하고 동작이 바뀌면 관련 테스트와 문서도 수정해 주세요. PR에 변경 이유, 확인한 명령과 결과, 미검증 사항을 적어 주세요. 화면 변경은 가상의 데이터를 사용한 전후 캡처가 좋습니다. 외부 연동 검증에는 개인 일정이 없는 별도 테스트 계정을 사용하세요.
