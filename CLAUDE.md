# 연말정산 모의계산기

2026년 귀속 근로소득 연말정산 모의계산기. 빌드 과정이 없는 정적 웹페이지다.

## 파일
- `index.html`: 화면과 화면 동작. 디자인은 '모노톤' 규칙(홈페이지 폴더의 `모노톤.md`, 10-1 가시성 보완 포함)을 따른다.
- `tax.js`: 세금 계산. 세법 숫자는 모두 여기에 있다.
- `pdf-read.js`: 원천징수영수증·간소화 PDF 읽기(pdf.js 3.11.174를 CDN에서 불러옴).

## 주소
- GitHub: https://github.com/cho-kyeongseon/yearend-tax-calculator (main에 푸시하면 Vercel 자동 배포)
- Vercel 사이트: https://yearend-tax-calculator.vercel.app

## 작업 규칙
- 작업 폴더는 USB이고, GitHub는 백업과 Vercel 배포용이다.
- 기본 작업 브랜치는 main. 다른 브랜치는 요청할 때만 쓴다.
- 작업이 한 단락 끝나면 HANDOFF.md를 업데이트한다.
- 드라이브 문자(D:, E: 등)를 코드에 적지 않는다.
- 저장소가 공개(Public)다. 실제 급여자료·간소화 PDF·주민등록번호는 절대 커밋하지 않는다.
- 세법 숫자를 바꿀 때는 법제처 조문과 부칙(적용 시기)을 확인하고, `index.html`의 안내 문구도 같이 고친다.
