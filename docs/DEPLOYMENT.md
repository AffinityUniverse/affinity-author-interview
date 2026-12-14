# GitHub Pages와 Supabase 배포 안내

이 문서는 `AffinityUniverse/affinity-author-interview`의 첫 배포와 이후 운영 절차를 설명합니다. 소스와 워크플로가 준비되어 있어도 저장소 생성, 서버 설정, 배포 실행, 실제 저장·업로드 확인을 마친 뒤 운영 완료로 기록합니다.

## 1. 배포 주소와 구성

| 항목 | 값 |
|---|---|
| GitHub 소유자 | `AffinityUniverse` |
| 저장소 | `affinity-author-interview` |
| 기본 브랜치 | `main` |
| Pages 기본 주소 | `https://affinityuniverse.github.io/affinity-author-interview/` |
| 관리자 화면 | 기본 주소 뒤에 `#/admin` |
| 작가 화면 | 기본 주소 뒤에 `#/i/<전용 토큰>` |
| 정적 결과물 | `dist/` |
| Edge Function | `author-interview` |
| API 루트 | `https://YOUR_PROJECT_REF.supabase.co/functions/v1/author-interview/api/` |
| 사진 버킷 | `af-author-interview-photos` — private |

Pages 기본 주소는 2026-12-14 배포 후 HTTP 200 응답을 확인했습니다. API 루트의 `YOUR_PROJECT_REF`는 운영 대상 Supabase 프로젝트로 바꿔야 하는 자리표시자입니다. 배포별 결과는 GitHub Actions의 `github-pages` 환경과 아래 확인 기록을 함께 확인합니다.

정적 화면은 공개 주소로 제공하고, 관리자 계정과 인터뷰 데이터 접근은 Supabase가 검증합니다. Supabase 프로젝트의 관리 권한과 GitHub 저장소의 생성·Pages 설정 권한이 필요합니다.

## 2. Supabase 데이터베이스 준비

먼저 사용할 프로젝트를 확인하고, 프로젝트의 SQL 실행과 Auth API가 정상 응답하는지 확인합니다. 프로젝트 목록에 표시되는 상태만으로 DB 연결·인증 동작이 확인된 것은 아닙니다.

적용할 초기 마이그레이션:

`supabase/migrations/20261214061747_author_interview_backend.sql`

이 파일은 다음 전용 테이블과 관련 RPC를 만듭니다.

| 테이블 | 저장 내용 |
|---|---|
| `af_author_interview_config` | 허용 관리자 이메일, 허용 origin, 앱 기본 주소 |
| `af_author_interviews` | 작가·저서·질문·답변·상태·리비전·전용 토큰 |
| `af_author_interview_photos` | 사진 소속, 파일명·형식·크기, 저장 키 |
| `af_author_interview_setup_tokens` | 일회용 설정 토큰의 SHA-256 해시, 허용 이메일, 만료·사용 시각 |

테이블에 RLS가 켜져 있고 `anon`·`authenticated`의 직접 접근 권한은 없습니다. 이 앱의 RPC는 서버의 `service_role`만 실행합니다. 기존 프로젝트를 이용할 때는 기존 마이그레이션 이력과 함께 적용 대상을 검토합니다.

CLI 3.6.0을 사용할 경우 프로젝트 루트에서 실행합니다.

`supabase/config.jsonc`에는 이 앱의 로컬 프로젝트 식별자와 `functions.author-interview.verify_jwt=false`만 설정되어 있습니다. 기존 프로젝트의 Auth·SMTP·사이트 주소를 덮어쓰는 설정은 없으며 `config push`는 이 배포 절차에 포함하지 않습니다.

```sh
npx supabase@3.6.0 login
npx supabase@3.6.0 db push --remote=YOUR_PROJECT_REF --dry-run
npx supabase@3.6.0 db push --remote=YOUR_PROJECT_REF
```

`YOUR_PROJECT_REF`를 확인한 프로젝트 식별자로 바꿉니다. dry-run에 표시된 마이그레이션과 대상 프로젝트가 맞는지 확인하고 실제 적용을 진행합니다. 공유 프로젝트의 기존 마이그레이션 이력이 다르면 해당 운영 이력을 먼저 맞춥니다. 기존 이력을 지우거나 강제로 재작성하지 않습니다.

운영 설정은 Supabase SQL Editor 등 권한 있는 관리 경로에서 등록합니다. 실제 관리자 이메일은 공개 소스에 기록하지 않습니다.

```sql
INSERT INTO public.af_author_interview_config
  (singleton, allowed_admin_emails, allowed_origins, app_url)
VALUES (
  true,
  ARRAY['YOUR_ADMIN_EMAIL'],
  ARRAY['https://affinityuniverse.github.io'],
  'https://affinityuniverse.github.io/affinity-author-interview/'
);
```

이 INSERT는 최초 설정용입니다. 이미 설정이 있다면 기존 값을 확인하고 필요한 필드만 UPDATE합니다.

- `allowed_admin_emails`: 실제 관리자 이메일 목록. 인증된 계정이라도 이 목록에 없으면 관리자 기능을 사용할 수 없습니다.
- `allowed_origins`: 브라우저 origin만 입력합니다. 운영 기본값은 `https://affinityuniverse.github.io`이며 경로나 마지막 슬래시를 붙이지 않습니다.
- `app_url`: 저장소 경로와 마지막 슬래시를 포함한 앱 기본 주소입니다.
- 로컬 개발이 필요하면 실제 개발 서버 origin을 추가합니다. 예: `http://localhost:5173`. 개발 서버의 포트가 달라지면 그 origin에 맞춰 설정합니다.

## 3. Edge Function 배포

함수 소스는 `supabase/functions/author-interview/`에 있습니다.

```sh
npx supabase@3.6.0 functions deploy author-interview --remote=YOUR_PROJECT_REF --no-verify-jwt --use-api
```

이 함수는 작가 전용 토큰, 관리자 Supabase JWT, 일회용 설정 토큰을 요청 종류별로 직접 검증합니다. 따라서 함수의 플랫폼 JWT 사전 검사는 `verify_jwt=false`로 배포합니다. 작가 인터뷰는 Supabase 로그인 없이 전용 링크로 이용합니다.

서버가 사용하는 설정은 다음과 같습니다.

| 서버 설정 | 제공 방식 |
|---|---|
| `SUPABASE_URL` | Supabase Edge Function 런타임 |
| `SUPABASE_SECRET_KEYS`의 `default` 키 | Supabase가 제공하는 서버 전용 키 |
| `SUPABASE_SERVICE_ROLE_KEY` | 기존 프로젝트 키 방식의 서버 전용 대체값 |
| 허용 이메일·origin·앱 주소 | `af_author_interview_config` |

서버 전용 키는 GitHub Pages 워크플로, `VITE_` 변수, 소스 파일에 넣지 않습니다. Pages 배포는 공개 설정값만 사용합니다. 키 값이나 작성 답변·사진·설정 토큰을 로그에 출력하지 않습니다.

## 4. GitHub 저장소와 Pages 설정

1. `AffinityUniverse` 계정에서 `affinity-author-interview` 저장소를 준비합니다.
2. 소스와 `package-lock.json`을 `main` 브랜치에 올립니다. 저장소 공개 범위는 사용할 GitHub Pages 플랜과 운영 정책에 맞춥니다.
3. 저장소의 Settings → Pages → Build and deployment에서 Source를 GitHub Actions로 선택합니다.
4. Settings → Secrets and variables → Actions → Variables에 아래 공개 설정을 등록합니다.
5. Actions에서 `Deploy author interview to GitHub Pages`를 실행합니다. 이후 `main`에 반영하면 같은 워크플로가 실행됩니다.

| Repository variable | 필수 | 값 |
|---|---|---|
| `VITE_SUPABASE_URL` | 예 | `https://YOUR_PROJECT_REF.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | 예 | 해당 프로젝트의 공개용 publishable 키 |
| `VITE_SUPABASE_ANON_KEY` | 대체값 | 기존 anon 키를 쓰는 프로젝트만 사용. publishable 키가 있으면 해당 값이 우선 |
| `VITE_INTERVIEW_API_URL` | 선택 | 기본값과 다른 경우 함수 루트 URL. 예: `https://YOUR_PROJECT_REF.supabase.co/functions/v1/author-interview` |
| `VITE_AUTH_RECOVERY_ENABLED` | 선택 | 기본값 `false`. Auth 복귀 URL·이메일 설정 확인 후 `true`로 재배포하면 비밀번호 재설정 메일 기능 활성화 |
| `VITE_BASE_PATH` | 선택 | 기본값 `/affinity-author-interview/` |

변수를 바꾼 뒤에는 새 빌드·배포가 필요합니다. `VITE_` 변수는 빌드 때 브라우저 자바스크립트에 포함됩니다. 워크플로는 누락된 공개 설정, `sb_secret_` 키, `anon`이 아닌 JWT가 입력되면 빌드를 중단합니다.

워크플로는 다음 순서로 동작합니다.

1. 소스를 확인하고 Node.js 22를 준비합니다.
2. GitHub Pages와 공개 빌드 설정을 확인합니다.
3. `npm ci`, `npm run typecheck`, `npm test`, `npm run build`를 실행합니다.
4. `dist/`만 Pages artifact로 업로드합니다.
5. 빌드가 성공한 `main`의 artifact를 `github-pages` 환경으로 배포합니다.

`contents: read`를 기본 권한으로 사용하고, 배포 job에만 `pages: write`와 `id-token: write`를 부여합니다. Pages 설정 조회를 위해 build job에는 `pages: read`가 있습니다. Supabase 서비스 키와 GitHub 개인 액세스 토큰을 프런트엔드 빌드에 전달하지 않습니다.

## 5. 첫 관리자 계정 연결과 사진 버킷 준비

최초 설정은 운영자가 일회용 설정 토큰으로 `POST /api/setup`을 호출합니다. 이 과정이 비공개 사진 버킷을 생성·검증하고 관리자 인증 링크를 발급합니다.

| 관리자 상태 | 요청 mode | 링크를 연 뒤 |
|---|---|---|
| Supabase Auth에 없는 새 이메일 | `invite` | 초대를 확인한 뒤 관리자가 초기 비밀번호를 설정 |
| 이미 있는 Supabase 계정 | `magiclink` | 기존 계정으로 인증 후 관리자 화면 진입 |

설정 API는 이메일을 발송하지 않습니다. 반환된 관리자 전용 링크를 해당 관리자에게 비공개로 전달합니다. 기존 계정의 비밀번호를 바꾸지 않습니다.

설정 요청 본문의 구조는 다음과 같습니다. 아래 값은 설명용 자리표시자입니다.

```json
{
  "email": "YOUR_ADMIN_EMAIL",
  "setupToken": "RANDOM_32_BYTE_HEX_TOKEN",
  "mode": "invite"
}
```

원문 설정 토큰은 32바이트 난수의 64자리 hex 문자열입니다. DB에는 원문 대신 그 문자열의 SHA-256 해시만 넣습니다.

```sql
INSERT INTO public.af_author_interview_setup_tokens
  (token_hash, email, expires_at)
VALUES (
  'SHA256_OF_SETUP_TOKEN',
  'YOUR_ADMIN_EMAIL',
  now() + interval '30 minutes'
);
```

해당 이메일은 먼저 관리자 허용 목록에 등록되어 있어야 합니다. 설정 토큰은 한 번 사용되면 재사용할 수 없습니다. 처리 도중 실패했을 때도 이미 사용 처리될 수 있으므로 새 토큰을 발급합니다. API가 반환하는 인증 링크의 유효기간은 Supabase Auth의 설정을 따릅니다.

### 원문 토큰을 출력하지 않고 설정하는 예시

아래 코드를 운영자 PC의 임시 `.mjs` 파일로 저장하고 `node 파일명.mjs`로 실행할 수 있습니다. 원문 설정 토큰은 프로세스 메모리에서만 사용합니다. 출력되는 SQL에는 해시만 들어갑니다. 마지막 관리자 링크는 저장소 밖의 권한이 제한된 임시 파일로 저장합니다.

```js
import { randomBytes, createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const input = createInterface({ input: stdin, output: stdout });
try {
  const projectRef = (await input.question('Supabase project ref: ')).trim();
  const email = (await input.question('허용된 관리자 이메일: ')).trim().toLowerCase();
  const mode = (await input.question('신규 invite / 기존 magiclink: ')).trim();
  if (!/^[a-z]{20}$/.test(projectRef) || !email.includes('@') ||
      !['invite', 'magiclink'].includes(mode)) {
    throw new Error('프로젝트·이메일·mode를 확인해주세요.');
  }

  const setupToken = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(setupToken, 'utf8').digest('hex');
  const sqlString = (value) => "'" + value.replaceAll("'", "''") + "'";
  console.log(
    'INSERT INTO public.af_author_interview_setup_tokens ' +
    '(token_hash, email, expires_at) VALUES (' +
    sqlString(tokenHash) + ', ' + sqlString(email) +
    ", now() + interval '30 minutes');"
  );
  await input.question('확인한 프로젝트에서 위 SQL을 실행한 후 Enter: ');

  const endpoint = 'https://' + projectRef +
    '.supabase.co/functions/v1/author-interview/api/setup';
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, setupToken, mode }),
  });
  const result = await response.json();
  if (!response.ok || typeof result.setupUrl !== 'string') {
    throw new Error(result.code || 'SETUP_FAILED');
  }
  const directory = await mkdtemp(join(tmpdir(), 'af-interview-onboarding-'));
  const destination = join(directory, 'admin-link.txt');
  await writeFile(destination, result.setupUrl + '\n', { mode: 0o600 });
  console.log('관리자 전용 링크 파일: ' + destination);
  console.log('해당 관리자에게 비공개로 전달한 뒤 임시 파일을 삭제해주세요.');
} finally {
  input.close();
}
```

이 예시는 운영자 PC에서 직접 실행하는 절차입니다. GitHub Actions나 공유 로그 환경에서 실행하지 않습니다. 실제 토큰과 인증 링크를 README, 저장소 이슈, 커밋에 복사하지 않습니다.

## 6. 관리자 로그인과 비밀번호 재설정

초기 설정을 마치면 `#/admin`에서 이메일·비밀번호로 로그인합니다. 초대 링크는 `#/auth?token_hash=...&type=invite`, 기존 계정 링크는 `type=magiclink`로 열립니다. 앱이 Supabase에서 토큰을 검증한 뒤 관리자 서버 권한을 확인합니다.

비밀번호 재설정 메일 기능은 현재 활성화하지 않았습니다. `VITE_AUTH_RECOVERY_ENABLED`는 기본값이 `false`이며, 정확히 `true`로 빌드할 때만 로그인 화면의 재설정 버튼과 메일 요청이 활성화됩니다. 일반 로그인·초대·`magiclink`에는 이 설정이 영향을 주지 않습니다.

활성화하려면 다음 순서로 설정합니다.

1. Supabase Auth의 Redirect URLs에 아래 앱 복귀 주소를 추가합니다.
2. 해당 프로젝트의 이메일 발송 설정과 제한을 확인합니다.
3. GitHub 저장소의 Settings → Secrets and variables → Actions → Variables에서 `VITE_AUTH_RECOVERY_ENABLED`를 `true`로 설정합니다.
4. Pages 워크플로를 다시 실행하여 새 설정으로 빌드·배포합니다.
5. 관리자가 로그인 화면에서 직접 재설정 메일을 요청하고, 메일 링크의 앱 복귀와 비밀번호 변경을 확인합니다.

`https://affinityuniverse.github.io/affinity-author-interview/?auth=recovery`

2026-12-14 확인 시점에는 이 복귀 주소를 아직 등록하지 않아 메일 복구 기능을 비활성 상태로 유지합니다. 다시 끄려면 Repository Variable을 `false`로 바꾸고 Pages를 재배포합니다.

기존 프로젝트가 다른 앱에서도 사용 중이면 기존 Site URL·Redirect URLs를 보존하고 이 앱에 필요한 복귀 주소만 추가합니다. 비밀번호 재설정 이메일은 기능을 활성화한 상태에서 사용자가 재설정을 요청했을 때 발송됩니다.

초기 설정 링크 방식은 앱이 `token_hash`를 직접 검증하므로 기존 계정 비밀번호나 공유 프로젝트의 이메일 템플릿을 변경할 필요가 없습니다.

## 7. 배포 후 실제 확인

2026-12-14의 로컬 확인 결과는 `npm run typecheck`, `npm test` 19개(클라이언트 10개·PGlite Postgres 9개), `npm run build` 통과입니다. Edge Function은 Deno 2.9.9로 형식 검사를 통과했습니다.

### Pages 배포 확인 기록 · 2026-12-14

| 확인 항목 | 결과 |
|---|---|
| 배포 소스 | `main`의 커밋 [`4ede737c9734ea5c1c33d43c6b85171661d981e4`](https://github.com/AffinityUniverse/affinity-author-interview/commit/4ede737c9734ea5c1c33d43c6b85171661d981e4) |
| 원격 CI·배포 | [Actions 실행 49225018962](https://github.com/AffinityUniverse/affinity-author-interview/actions/runs/49225018962)의 형식 검사·19개 테스트·빌드·Pages 배포 성공 |
| 공개 주소 | [GitHub Pages 화면](https://affinityuniverse.github.io/affinity-author-interview/) HTTP 200 |
| 폰트·로고 | Poppins 4종·Noto Sans KR 1종·공식 로고 HTTP 200, 배포 파일과 소스의 해시 일치 |
| 배포 CSS | `font-size` 값이 24px/18px/14px로 구성됨 |
| 390px 브라우저 | 가로 넘침 없음, 제목 24px·소제목 18px·본문 14px 확인 |

### Supabase 배포 확인 기록 · 2026-12-14

| 확인 항목 | 결과 |
|---|---|
| 원격 마이그레이션 | version `20261214061747`, name `author_interview_backend` 적용 성공. 로컬 파일명도 이 원격 이력에 맞춤 |
| Edge Function | `author-interview` v1, ACTIVE |
| 세션 API | `GET /api/session` HTTP 200, 설정한 origin에 대한 CORS 응답 확인 |
| 전용 테이블 4개 | RLS 활성화, `anon`·`authenticated`의 직접 접근 권한 없음 |
| RPC 13개 | `SECURITY INVOKER`, `anon`·`authenticated`의 실행 권한 없음 |
| 사진 버킷 | `af-author-interview-photos` private, 10MB 제한, JPEG·PNG·WEBP 허용 |
| 관리자 인증 | `POST /api/setup`, `mode: magiclink` 요청 HTTP 200, 발급한 링크로 실제 로그인 성공 |

### 실제 서비스·브라우저 확인 기록 · 2026-12-14

어린이·성인 인터뷰 각각 22개, 총 44개 실제 HTTP 검증이 모두 통과했습니다.

| 확인 범위 | 결과 |
|---|---|
| 답변 저장 | 저장 후 재조회 일치, 이전 revision의 저장 요청 409 |
| 제출 전 필수 항목 | 답변 또는 사진이 빠진 제출 요청 422 |
| 사진 | 1장·2장 업로드, 원본 바이트 다운로드, 3번째 사진 차단, 삭제 후 재업로드 통과 |
| 최종 제출 | 최종 제출 성공 후 답변·사진 변경 차단 |
| 접근 제한 | 잘못된 작가 토큰과 익명 관리자 요청 차단 |
| 성인 작성 브라우저 | 1번 답변 실제 입력 → 임시저장 → 새로고침 후 입력 내용 유지 |
| 어린이 제출 브라우저 | 제출 완료·읽기 전용 표시, 64×64 테스트 사진 2장 렌더링 확인 |
| 안내·모바일 | 요청한 사진 안내 원문 일치, 390px에서 24px/18px/14px와 가로 넘침 없음 확인 |
| 관리자 브라우저 | 실제 로그인 후 대시보드, 신규 인터뷰 등록, 전용 링크 자동 생성 확인 |
| 관리자 제출 상세 | 제출한 답변 8개·사진 1장 열람, 64×64 테스트 사진 표시 확인 |
| 수정 허용 | 제출 상태에서 수정 허용 후 `draft`로 전환 |
| 보관 | `archived`로 전환, 작가 링크 차단 안내, 관리자의 서명 URL 사진 열람 확인 |
| 복원 | 작가 화면의 8개 답변을 다시 편집할 수 있고 기존 답변이 유지됨 |

합성 테스트 기록 3개와 사진을 정리했으며, 해당 인터뷰·사진 메타데이터·Storage 객체의 잔여 수가 모두 0임을 확인했습니다. 비밀번호 재설정 복귀 주소는 아직 등록하지 않아 메일 요청 기능을 비활성 상태로 유지하며, 향후 활성화 시 §6의 이메일 복귀 흐름을 별도로 확인합니다.

Edge Function 형식 검사는 `npm ci` 이후 다음 명령으로 다시 실행할 수 있습니다.

```sh
npx --yes deno@2.9.9 check --node-modules-dir=manual --cached-only --config supabase/functions/author-interview/deno.json supabase/functions/author-interview/index.ts
```

운영 완료를 기록하기 전에 아래 흐름을 직접 확인합니다.

1. 관리자 허용 계정으로 로그인하고, 허용되지 않은 계정에는 관리자 기능이 열리지 않는지 확인합니다.
2. 어린이·성인 인터뷰를 각각 생성해 8문항·9문항, 작가명·저서명 자동 반영, 전용 링크를 확인합니다.
3. 별도 브라우저에서 작가 링크를 열고 로그인 없이 답변을 저장한 뒤 새로고침합니다. 다른 기기에서도 서버 저장본이 열리는지 확인합니다.
4. 사진 1~2장 업로드, 3번째 사진 차단, 삭제, 사진이 없거나 답변이 빠졌을 때 제출 차단을 확인합니다.
5. 최종 제출 후 편집 잠금, 관리자 답변·사진 열람·다운로드, 수정 허용 후 재제출을 확인합니다.
6. 보관 후 작가 링크 차단, 관리자 보관함 열람, 복원 후 링크 재사용을 확인합니다.
7. 데스크톱과 모바일에서 Poppins·Noto Sans KR 로딩과 24px/18px/14px 규격, 긴 저서명·질문 표시를 확인합니다.

테스트용 인터뷰는 식별 가능한 이름으로 만들고 확인 후 보관합니다. 배포 기록에는 Git commit, Actions 실행 결과, 함수 배포 버전, 적용한 마이그레이션과 위 확인 결과를 남깁니다.

## 8. 운영 중 변경

- 화면 수정: `npm run typecheck`, `npm test`, `npm run build` 후 `main`에 반영합니다.
- 공개 빌드 변수 수정: Repository Variables를 바꾸고 Pages 워크플로를 다시 실행합니다.
- 함수 수정: 필요한 검증 후 `author-interview` 함수만 다시 배포합니다.
- DB 구조 수정: 새 마이그레이션을 추가하고 dry-run에서 적용 대상을 확인합니다.
- 관리자 추가: 운영 설정의 허용 이메일에 추가한 뒤 해당 계정을 연결합니다. 관리자별 인터뷰 소유권은 유지됩니다.
- 관리자 제거: 허용 이메일 목록에서 제거합니다. 기존 인터뷰 소유권은 자동으로 다른 계정에 이전되지 않습니다.
- 사용자 도메인 변경: Pages 도메인, `VITE_BASE_PATH`, 서버 `allowed_origins`·`app_url`, Auth 복귀 주소를 함께 맞추고 다시 배포합니다.

보관함의 관리자 사진 미리보기는 5분짜리 서명 URL을 사용합니다. 화면을 오래 열어둔 뒤 사진이 열리지 않으면 상세 화면을 다시 열어 새 URL을 받습니다. 이 임시 링크도 관리자 전용 자료로 취급합니다.

## 9. 문제 확인

| 현상 | 확인할 항목 |
|---|---|
| Pages workflow에서 설정 누락으로 중단 | Repository Variables의 프로젝트 URL·공개 키 |
| Pages 설정을 찾을 수 없음 | 저장소 Settings → Pages의 Source가 GitHub Actions인지 확인 |
| 화면은 열리지만 API 요청이 실패 | 프로젝트 DB·Auth 상태, 함수 배포, 공개 URL·키, 운영 설정 |
| `ORIGIN_REJECTED` | `allowed_origins`에 현재 브라우저의 정확한 origin이 있는지 확인 |
| 로그인했지만 관리자 접근 거부 | 로그인 이메일과 허용 이메일, 해당 인터뷰 소유자 |
| 사진 업로드 시 저장소 오류 | 초기 설정 API 실행 여부와 private 버킷 상태 |
| `SETUP_REJECTED` | 설정 이메일, 허용 목록, 토큰 해시, 만료·사용 여부 |
| `SETUP_LINK_FAILED` | Supabase Auth 상태와 신규/기존 계정 mode를 확인하고 새 토큰 발급 |
| 새로고침 시 경로 오류 | `#/admin`, `#/i/...` 주소와 빌드 기본 경로 |
| 사진·폰트가 보이지 않음 | `/affinity-author-interview/` 기본 경로와 배포 자산 |
| 저장 충돌 | 비교 화면에서 질문별 답변을 선택하고 다시 저장 |
| 최종 제출 후 수정 불가 | 관리자가 수정 허용을 선택했는지 확인 |

## 10. 고정한 GitHub Actions와 공식 자료

2026-12-14에 공식 릴리스와 실제 action 정의를 확인하고 전체 commit SHA로 고정했습니다.

| Action | 릴리스 | 고정 SHA |
|---|---|---|
| `actions/checkout` | [v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1) | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | [v7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0) | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `actions/configure-pages` | [v6.0.0](https://github.com/actions/configure-pages/releases/tag/v6.0.0) | `45bfe0192ca1faeb007ade9deae92b16b8254a0d` |
| `actions/upload-pages-artifact` | [v5.0.0](https://github.com/actions/upload-pages-artifact/releases/tag/v5.0.0) | `fc324d3547104276b827a68afc52ff2a11cc49c9` |
| `actions/deploy-pages` | [v5.0.1](https://github.com/actions/deploy-pages/releases/tag/v5.0.1) | `368f82528645a54fb793d4d04e342629a3f51346` |

- [GitHub Pages의 사용자 지정 워크플로](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
- [GitHub Actions의 권한과 action SHA 고정](https://docs.github.com/en/actions/reference/security/secure-use).
- [Vite의 GitHub Pages 배포와 기본 경로](https://vite.dev/guide/static-deploy.html#github-pages).
- [Supabase CLI 명령](https://supabase.com/docs/reference/cli).
- [Supabase Edge Function 배포](https://supabase.com/docs/guides/functions/deploy).
- [Supabase 함수 환경 변수](https://supabase.com/docs/guides/functions/secrets).
- [Supabase 인증 복귀 주소](https://supabase.com/docs/guides/auth/redirect-urls).
- [Supabase 인증 토큰과 이메일 템플릿](https://supabase.com/docs/guides/auth/auth-email-templates).
