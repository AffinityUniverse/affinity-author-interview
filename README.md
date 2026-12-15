# Affinity Universe 작가 인터뷰

관리자가 작가명·저서명·인터뷰 유형을 등록하면 전용 링크를 만들고, 작가는 그 링크에서 답변과 사진을 저장하고 제출하는 웹앱입니다. GitHub Pages에 정적 화면을 배포하고 Supabase에서 인증·인터뷰 데이터·사진을 처리합니다.

저장소는 [`AffinityUniverse/affinity-author-interview`](https://github.com/AffinityUniverse/affinity-author-interview)입니다. GitHub Pages 배포가 완료되어 [공개 화면](https://affinityuniverse.github.io/affinity-author-interview/)에서 HTTP 200 응답을 확인했습니다. Supabase 연결과 실제 저장·업로드 검증은 아래 검증 상태에서 별도로 기록합니다.

- 관리자: `https://affinityuniverse.github.io/affinity-author-interview/#/admin`
- 작가: `https://affinityuniverse.github.io/affinity-author-interview/#/i/<전용 토큰>`
- 첫 배포와 관리자 계정 설정: [배포 안내](docs/DEPLOYMENT.md)

## 이용 흐름

1. 관리자가 등록된 이메일과 비밀번호로 로그인합니다.
2. 작가명·저서명을 입력하고 어린이 또는 성인 인터뷰를 선택합니다.
3. 생성된 작가 전용 링크를 복사해 해당 작가에게 전달합니다.
4. 작가는 답변을 작성하고 사진을 첨부합니다. 자동저장과 임시저장을 사용할 수 있습니다.
5. 최종 제출 후 관리자는 작성 내용과 사진을 확인하고 내려받습니다.

| 화면 | 기능 |
|---|---|
| `#/admin` | 인터뷰 등록, 검색, 상태별 조회, 링크 복사, 답변·사진 확인, 답변 TXT 다운로드, 수정 허용, 보관·복원 |
| `#/i/<token>` | 작가명·저서명 자동 반영, 유형별 질문, 답변 입력, 사진 업로드, 임시저장, 최종 제출 |
| 관리자 메뉴의 인터뷰 양식 | 어린이·성인 질문 원문과 사진 안내 확인 |
| `#/auth?...` | 관리자 초대·로그인·비밀번호 재설정 링크 처리 |

주소의 `#` 뒤에서 화면을 구분하므로 작가 링크를 직접 열거나 새로고침해도 GitHub Pages의 별도 경로 재작성 설정이 필요하지 않습니다.

## 저장과 제출 규칙

- 어린이 인터뷰는 8문항, 성인 인터뷰는 9문항입니다. 인터뷰를 생성할 때 질문을 함께 보관합니다.
- 입력을 멈추면 자동저장을 시도하며, 임시저장 버튼으로도 저장할 수 있습니다. 서버 응답을 확인한 뒤 저장 완료 상태를 표시합니다.
- 서버에 저장되지 않은 답변은 현재 브라우저의 임시 복구 데이터로 보관합니다. 다른 기기에서 이어 쓰려면 서버 저장이 완료되어야 합니다.
- 다른 화면에서 변경한 내용과 충돌하면 답변을 비교해 사용할 내용을 선택합니다.
- 답변은 문항당 최대 10,000자이며 줄바꿈과 공백을 보존합니다.
- 사진은 JPG·PNG·WEBP 형식으로 1~2장, 장당 10MB 이하입니다. 손상되었거나 지원하지 않는 사진은 다시 선택해야 합니다.
- 모든 답변과 사진 1~2장을 갖추어야 최종 제출할 수 있습니다.
- 제출 후에는 읽기 전용입니다. 관리자가 수정 허용을 선택하면 같은 링크에서 다시 작성하고 제출합니다.
- 보관한 인터뷰는 작가 링크가 비활성화됩니다. 관리자는 보관함에서 답변·사진을 확인하거나 복원할 수 있습니다.

사진 영역에는 다음 문구를 그대로 사용합니다.

> ※ 작가 사진은 증명사진이나 프로필 사진 외에도 옆모습이 담긴 사진 등 자연스러운 일상 사진도 가능합니다.

## 구성과 접근 권한

| 구성 요소 | 역할 |
|---|---|
| React·Vite / GitHub Pages | 관리자·작가 화면, 폰트와 로고 등 정적 자산 |
| Supabase Auth | 관리자 이메일·비밀번호 로그인과 인증 링크 |
| Supabase Edge Function `author-interview` | 관리자 권한 확인, 인터뷰 저장·제출, 사진 접근 제어 |
| Supabase Postgres | 인터뷰, 질문 스냅샷, 답변, 상태, 리비전, 사진 메타데이터, 운영 설정 |
| Supabase private Storage | 작가 사진 원본 |

관리자는 Supabase에서 인증된 계정 중 서버에 등록한 허용 이메일만 이용할 수 있습니다. 인터뷰를 조회·수정할 때 해당 인터뷰의 소유자도 확인합니다. 화면에는 회원가입 기능이 없습니다.

작가 링크에는 256bit 난수 토큰이 들어 있습니다. 해당 링크를 아는 사람은 인터뷰와 사진을 열람할 수 있고, 제출 전에는 작성할 수 있습니다. 작가 본인에게만 전달하고 공개 게시글·저장소·이슈에 올리지 않습니다. 링크를 비활성화하려면 인터뷰를 보관합니다.

답변과 사진은 Supabase에 저장합니다. GitHub Pages는 화면과 정적 자산을 제공합니다. 서비스 역할 키, 관리자 비밀번호, 일회용 설정 토큰, 실제 인터뷰 데이터는 소스나 프런트엔드 환경 변수에 포함하지 않습니다. 공개용 Supabase 키는 서버 측 권한 확인과 함께 사용하는 브라우저 설정값입니다.

## 로컬 실행

Node.js 22.13 이상을 사용합니다. `package-lock.json`을 기준으로 설치합니다.

```sh
npm ci
cp .env.example .env.local
```

`.env.local`에 운영자가 확인한 공개 설정을 입력합니다.

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
VITE_BASE_PATH=/affinity-author-interview/
```

| 변수 | 용도 |
|---|---|
| `VITE_SUPABASE_URL` | 사용할 Supabase 프로젝트 URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase 공개용 publishable 키. 기존 프로젝트의 anon 키는 `VITE_SUPABASE_ANON_KEY`로도 지원 |
| `VITE_INTERVIEW_API_URL` | 선택. Edge Function의 루트 URL. 기본값은 `<VITE_SUPABASE_URL>/functions/v1/author-interview` |
| `VITE_AUTH_RECOVERY_ENABLED` | 선택. 기본값 `false`. Auth 복귀 주소와 이메일 설정을 확인한 뒤 `true`로 빌드하면 비밀번호 재설정 메일 기능 활성화 |
| `VITE_BASE_PATH` | 선택. 정적 사이트 기본 경로. 기본값은 `/affinity-author-interview/` |

`VITE_`로 시작하는 값은 브라우저 번들에 포함됩니다. Supabase `service_role`, `sb_secret_...`, 관리자 비밀번호를 넣지 않습니다.

```sh
npm run dev
npm run typecheck
npm test
npm run build
npm run preview
```

개발 서버가 표시한 주소에 기본 경로를 붙여 접속합니다. 로컬에서 실제 API를 사용할 때는 해당 로컬 origin도 서버의 `allowed_origins` 설정에 등록해야 합니다. 정적 빌드 결과는 `dist/`에 생성됩니다.

## 검증 상태

2026-12-14 기준으로 `npm run typecheck`, `npm test` 19개, `npm run build`가 통과했습니다. 테스트는 클라이언트 요청·인증·해시 경로 계약 10개와 PGlite의 실제 Postgres 엔진에서 실행한 마이그레이션·권한·경합·일회용 설정 토큰 검증 9개로 구성합니다. 각각 `npm run test:client`, `npm run test:backend`로 실행할 수 있습니다.

같은 날 커밋 [`4ede737c9734ea5c1c33d43c6b85171661d981e4`](https://github.com/AffinityUniverse/affinity-author-interview/commit/4ede737c9734ea5c1c33d43c6b85171661d981e4)의 [GitHub Actions 실행 49225018962](https://github.com/AffinityUniverse/affinity-author-interview/actions/runs/49225018962)에서 원격 형식 검사·19개 테스트·빌드와 Pages 배포가 모두 성공했습니다. 공개 페이지, Poppins 4종, Noto Sans KR 1종, 공식 로고의 HTTP 200 응답을 확인했고 배포된 폰트·로고 파일의 해시가 소스와 일치했습니다. 배포 CSS와 390px 브라우저 화면에서 제목 24px·소제목 18px·본문 14px를 확인했으며 가로 넘침이 없었습니다.

Supabase 마이그레이션 `20261214061747`이 적용되었고 Edge Function `author-interview` v1은 ACTIVE 상태입니다. 세션 API의 HTTP 200·허용 origin 응답, 테이블·RPC 접근 제한, 비공개 사진 버킷을 확인했습니다. 어린이·성인 인터뷰 각각 22개, 총 44개 실제 HTTP 검증에서 저장·재조회·충돌 처리·사진 업로드와 다운로드·제출 및 편집 잠금·잘못된 접근 차단이 모두 통과했습니다.

브라우저에서는 성인 답변 입력 후 임시저장·새로고침 유지, 어린이 제출 완료·읽기 전용·사진 2장 표시, 사진 안내 원문 일치를 확인했습니다. 관리자의 `magiclink` 실제 로그인, 대시보드, 신규 인터뷰 등록과 전용 링크 자동 생성도 확인했습니다. 제출 답변·사진 열람, 수정 허용, 보관 시 작가 접근 차단과 관리자 사진 열람, 복원 후 기존 답변 유지·재편집까지 검증했습니다. 합성 테스트 기록 3개와 사진을 정리했으며, 해당 인터뷰·사진 메타데이터·Storage 객체의 잔여 수가 모두 0임을 확인했습니다.

비밀번호 재설정 메일 기능은 현재 활성화하지 않아 요청 버튼과 메일 요청을 사용할 수 없습니다. 복귀 URL을 등록한 뒤 `VITE_AUTH_RECOVERY_ENABLED=true`로 다시 배포하면 활성화됩니다. 일반 로그인·초대·`magiclink`는 사용할 수 있습니다. 세부 결과와 활성화 절차는 [배포 안내](docs/DEPLOYMENT.md)를 참고합니다.

## 업데이트

화면 수정은 형식 검사·테스트·빌드 후 `main`에 반영합니다. 저장소의 Pages 워크플로가 정적 화면을 배포합니다. DB 구조나 Edge Function 변경은 [배포 안내](docs/DEPLOYMENT.md)의 백엔드 절차를 함께 진행합니다. 적용한 DB 마이그레이션은 새 파일로 이어서 관리합니다.

## 디자인과 폰트

참고 화면의 `#0064FF` 헤더, 연회색 배경, 둥근 흰색 패널, 얇은 테두리를 사용합니다. 공식 Affinity Universe 원본 로고를 표시합니다.

| 용도 | 크기 |
|---|---:|
| 메인·브랜드·모달 제목과 통계 숫자 | 24px |
| 섹션 제목·소제목·질문 | 18px |
| 본문·답변·버튼·입력란·일반 라벨·안내·메타데이터 | 14px |

이 규격은 모바일에도 동일하게 적용합니다. 좌측 상단 브랜드 타이틀은 Cinzel 400(Regular)을 사용합니다. 그 외 영문·숫자는 Poppins 400/500/600/700, 한글은 Noto Sans KR 가변 폰트를 사용합니다. 공식 Google Fonts 원본의 전체 글리프를 유지한 WOFF2 파일을 자체 제공합니다.

- [Cinzel 라이선스](public/assets/Cinzel-OFL.txt): SIL Open Font License 1.1.
- [Poppins 라이선스](public/assets/Poppins-OFL.txt): SIL Open Font License 1.1.
- [Noto Sans KR 라이선스](public/assets/NotoSansKR-OFL.txt): SIL Open Font License 1.1.
- [폰트 원본 URL·변환 기록](public/assets/FONT-SOURCES.json).

## 인터뷰와 브랜드 출처

- [어린이 인터뷰 원문](https://docs.google.com/document/d/1bajwh2yDHbnrEYzslYcr95Q0MjxpazrJe6BVvpZHRwQ/edit).
- [성인 인터뷰 원문](https://docs.google.com/document/d/1Zn4Anuj49SluFq4Qfw-arK-AjdmTwyjZllovhuPEZ1w/edit). 첫 번째 탭의 9문항을 사용합니다. 두 번째 탭의 어린이 양식은 별도 유형으로 취급합니다.
- [공식 Affinity Universe 로고](https://cdn.imweb.me/upload/S20220201005ab0a1d8606/e1d613b2a7c80.png).
- [Google Fonts Cinzel](https://github.com/google/fonts/tree/main/ofl/cinzel), [Google Fonts Poppins](https://github.com/google/fonts/tree/main/ofl/poppins), [Google Fonts Noto Sans KR](https://github.com/google/fonts/tree/main/ofl/notosanskr).

## Gmail 제출 알림

[독립 Gmail 알림 설치 및 운영 안내](docs/MAIL_NOTIFICATIONS.md). 최종 제출 시 비공개 발송 대기열에 기록하고, 최초 Google 권한 승인 및 설치 이후 Google Apps Script에서 5분 간격으로 확인합니다. 발신·수신 계정과 연결 상태는 관리자 페이지의 메일 알림 설정에서 확인합니다.
