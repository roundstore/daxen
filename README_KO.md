# DAXEN 전체 프로젝트 패키지

2026-12-11 라이브러리에 보관된 DAXEN 소스 파일을 기준으로 구성했습니다.

## 포함 파일
- `index.html` — 로그인/회원가입, 앱 화면, 모드 선택 및 설정 UI
- `style.css` — DAXEN 스타일시트
- `script.js` — 상품·재고·판매, Supabase 인증/저장, 모드 UI, 데이터 내보내기, 계정 설정
- `supabase/migrations/20261211_daxen_setup_REVIEW_BEFORE_APPLY.sql` — DB 변경안 (검토 전 실행 금지)
- `supabase/functions/delete-account/index.ts` — 서버 측 계정 삭제 Edge Function
- `supabase/functions/_shared/cors.ts` — 공통 CORS 헤더

## 로컬 파일 적용
1. 기존 프로젝트 폴더 전체를 먼저 백업합니다.
2. `index.html`, `style.css`, `script.js`는 별도 테스트 복사본에서 먼저 확인합니다.
3. `script.backup.js`는 교체하거나 수정하지 않습니다.
4. HTML, CSS, JS 세 파일은 같은 폴더에 있어야 합니다.

## Supabase 주의
- SQL은 자동 실행용이 아닙니다. 기존 `user_data` 테이블 구조, 외래 키, RLS 및 정책을 확인하기 전에는 실행하지 마세요.
- 이 SQL은 `user_data`와 `user_profiles`의 기존 정책을 제거/재생성하고, auth.users에 대응하지 않는 orphan row를 삭제하는 구문을 포함합니다. 기존 프로젝트에 바로 실행하지 마세요. DB 백업 후 실제 스키마에 맞춰 검토해야 합니다.
- 계정 삭제 Edge Function에는 `SUPABASE_SERVICE_ROLE_KEY` 서버 Secret이 필요합니다. 이 키를 브라우저 코드나 공개 저장소에 넣으면 안 됩니다.
- Edge Function은 테스트 Supabase 프로젝트에서 먼저 검증하세요.

## 기능 및 미완료 연동
- PRO/BUSINESS 모드 선택과 설명 UI는 포함되어 있습니다. 결제 사업자 연동 및 실제 구독 권한 부여는 포함되어 있지 않으므로 유료 기능이 실제로 활성화된 상태가 아닙니다. 기본 권한은 FREE입니다.
- 무료 체험 데이터는 브라우저 `sessionStorage`에 보관됩니다. 체험 종료 버튼 또는 페이지 이탈 시 정리하도록 설계되어 있습니다. 새로고침은 같은 탭 세션을 유지합니다.
- CSV 내보내기는 상품/재고/판매 데이터를 각각 내려받고, Excel 내보내기는 여러 시트가 포함된 통합문서를 생성하도록 구성되어 있습니다.
- 실제 배포 전 회원가입, 로그인, 비밀번호 재설정/변경, 데이터 저장/복구, 내보내기, 체험 종료, 계정 삭제를 테스트 계정과 테스트 DB에서 검증해야 합니다.

## 검증 상태
- `script.js` JavaScript 구문 검사: 통과
- HTML ID 중복 검사: 중복 없음
- 실제 Supabase 연결 및 브라우저 전체 기능 테스트: 아직 수행하지 않음
