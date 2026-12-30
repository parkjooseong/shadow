<p align="center">
  <img src="public/shadow.svg" width="56" height="56" alt="">
</p>

<h1 align="center">SHADOW</h1>

<p align="center">
  <strong>한 시간짜리 약속, 정말 한 시간이면 될까요?</strong><br>
  준비부터 귀가와 회복까지, 일정이 차지하는 시간과 비용을 보여주는 캘린더입니다.
</p>

<p align="center">
  <a href="https://github.com/parkjooseong/shadow/archive/refs/heads/main.zip"><strong>소스 ZIP 다운로드</strong></a> ·
  <a href="#시작하기">실행 방법</a> ·
  <a href="docs/usage.md">사용 설명서</a> ·
  <a href="https://github.com/parkjooseong/shadow/issues">문제 제보</a>
</p>

![SHADOW 주간 화면. 수업과 약속은 단색 블록, 준비와 이동 및 회복은 사선으로 표시됩니다.](docs/images/week.png)

**15시부터 16시까지 치과 예약**이 있습니다. 준비에 20분, 오가는 데 각각 40분, 돌아와 쉬는 데 30분이 걸린다면 **14:00부터 17:10까지 총 3시간 10분**을 비워야 합니다. SHADOW는 이 앞뒤 시간을 ‘그림자’로 표시합니다. 일정을 끌어 옮기면 그림자도 따라오고, 다른 일정과 겹치는 시간을 알려줍니다.

## 시작하기

[Node.js 24.x](https://nodejs.org/en/download)를 설치하세요. npm은 Node.js에 포함되어 있습니다. **기본 캘린더에는 회원가입, API 키, 별도 데이터베이스 설치가 필요 없습니다.**

1. [ZIP 다운로드](https://github.com/parkjooseong/shadow/archive/refs/heads/main.zip) 후 압축을 풉니다. GitHub의 **Code → Download ZIP**을 사용해도 됩니다.
2. `package.json`이 보이는 `shadow-main` 폴더에서 터미널을 엽니다. Windows라면 파일 탐색기 주소창에 `powershell`을 입력하고 Enter를 누르세요.
3. 아래 명령을 한 줄씩 실행합니다. 첫 설치에는 인터넷 연결이 필요합니다.

```sh
npm ci
npm run dev
```

4. 터미널을 열어 둔 채 [http://localhost:5173](http://localhost:5173)을 엽니다. 주소가 다르면 터미널의 `Local` 주소를 사용하세요.

종료하려면 터미널에서 `Ctrl+C`를 누르세요. 다음부터는 같은 폴더에서 `npm run dev`만 실행하면 됩니다. Windows에서 스크립트 실행이 차단되면 `npm.cmd ci`, `npm.cmd run dev`를 사용하세요.

<details>
<summary>Git으로 내려받기</summary>

```sh
git clone https://github.com/parkjooseong/shadow.git
cd shadow
npm ci
npm run dev
```

</details>

> **데이터는 이 브라우저에 저장됩니다.** 기기·브라우저·접속 주소가 달라지면 기존 일정이 보이지 않을 수 있습니다. 브라우저 데이터를 지우거나 다른 기기로 옮기기 전에 **백업·ICS → JSON 백업 다운로드**로 사본을 보관하세요.

## 첫 일정 만들기

처음에는 빈 달력과 네 가지 일정 유형만 보입니다. 아래 화면은 예시 일정을 입력한 모습입니다.

1. **새 일정**을 누르고 제목을 `치과 정기검진`, 유형을 **병원**, 시간을 `15:00–16:00`으로 정합니다.
2. 교통비 `4000`, 식비 `12000`을 입력합니다. 저장 버튼 위에서 **3시간 10분 · 16,000원**을 확인하고 **일정 만들기**를 누릅니다.
3. 같은 날 17시에 다른 일정을 추가해 보세요. 진료는 끝났어도 회복 시간이 겹칩니다. 경고를 확인하고 그대로 저장하거나 시간을 옮길 수 있습니다.

| 하루의 그림자 | 실제 시간과 비용 | 한 달의 일정 |
| :---: | :---: | :---: |
| ![일간 보기에서 준비부터 회복까지](docs/images/day.png) | ![병원 일정의 총 시간과 예상 비용](docs/images/appointment.png) | ![모바일 월간 보기](docs/images/month.png) |

## 자주 쓰는 기능

| 하고 싶은 일 | 사용 방법 |
| --- | --- |
| 하루부터 한 달까지 보기 | 오른쪽 위 **− / +**로 일간·주간·월간을 오갑니다. 일간·주간의 **100%** 메뉴로 시간 간격을 50~200%로 조절합니다. |
| 일정 추가와 이동 | 빈 시간대를 더블클릭하거나 **새 일정**을 누릅니다. 드래그는 15분 단위이며, Enter로 열어 시각을 직접 바꿀 수도 있습니다. |
| 내 이동 시간 설정 | **일정 유형**에서 준비, 편도 이동, 회복, 교통비와 식비를 설정합니다. 기본값은 새 일정부터 적용됩니다. |
| 반복 일정 관리 | 매일·매주·매월 반복과 종일·여러 날 일정을 지원합니다. 반복 일정은 한 번만 또는 전체를 수정할 수 있습니다. |
| 지출과 시간 확인 | 제목·장소로 검색하거나 유형을 고른 뒤 **통계**를 열면 표시 기간의 일정 시간, 숨은 시간과 비용을 볼 수 있습니다. |
| 백업과 알림 | JSON으로 유형·비용까지 보관하거나 ICS로 다른 캘린더와 일정을 주고받습니다. 브라우저 알림은 켠 탭이 열려 있는 동안 동작합니다. |

기본 설정은 한국어, 서울 시간, 월요일 시작, 원화입니다. [자세한 조작법과 저장 문제 해결](docs/usage.md)

## 계정과 동기화가 필요하다면

기본 실행을 중지한 뒤 같은 폴더에서 아래 명령을 실행합니다.

```sh
npm run dev:full
```

[localhost:5173](http://localhost:5173)에서 **계정·연동**을 여세요. 화면과 로컬 API 서버가 함께 실행되며 계정 데이터는 `data/shadow.sqlite`에 저장됩니다. 로그인만으로 기존 일정이 업로드되지는 않습니다. 다른 기기에서 쓰려면 두 기기가 같은 서버에 접속할 수 있어야 합니다.

- **공유**는 생성 시점의 읽기 전용 복사본입니다. 링크를 가진 사람에게 장소와 비용도 보입니다.
- **Google Calendar · Outlook · Apple iCloud**는 별도 설정 후 전용 SHADOW 캘린더와 양방향 동기화합니다. 기존 기본 캘린더 전체를 자동으로 가져오지 않습니다.
- **이메일 확인과 비밀번호 복구**에는 메일 설정이 필요합니다. 실제 키와 비밀번호는 `.env.example`을 참고해 로컬 `.env`에만 보관하세요.

[서버 설정](docs/server.md) · [외부 캘린더 연결](docs/integrations.md) · [자동 동기화](docs/auto-sync.md) · [메일](docs/mail.md) · [계정 보안](docs/account-security.md) · [Docker 배포와 복원](docs/deployment.md)

## 개발과 기여

React · TypeScript · Vite로 화면을 만들고, 선택적으로 Node.js 24와 SQLite 서버를 사용합니다. [개발 및 기여 안내](CONTRIBUTING.md)에서 프로젝트 구조와 테스트 방법을 확인할 수 있습니다. [GitHub Actions 검사 결과](https://github.com/parkjooseong/shadow/actions/workflows/ci.yml)

문제를 발견했다면 [이슈](https://github.com/parkjooseong/shadow/issues)에 재현 순서와 사용 환경을 남겨 주세요. 개인 일정이나 백업 파일은 올리지 마세요.

## 라이선스와 출처

SHADOW 자체 코드에는 아직 별도의 라이선스를 지정하지 않았습니다. 아래 라이선스는 해당 글꼴과 아이콘에만 적용됩니다.

- [Pretendard](https://github.com/orioncactus/pretendard) — [SIL Open Font License 1.1](public/pretendard-license.txt)
- [Tabler Icons](https://github.com/tabler/tabler-icons) — [MIT License](public/tabler-icons-license.txt)
