// ============================================================
//  firebase-config.js - Firebase 설정값
//
//  My-Diary 프로젝트(my-diary-8f545)를 그대로 재사용합니다.
//  Golf_rounding 앱은 동일 Firebase 프로젝트의
//  'rounds' 컬렉션에 라운드 데이터를 저장합니다.
//
//  Firestore 'rounds' 컬렉션 문서 구조:
//    - userId        : 사용자 UID (사용자별 데이터 분리)
//    - courseName    : 골프장 이름
//    - date          : 날짜 (YYYY-MM-DD)
//    - courseType    : 코스 종류 ('full' | 'out' | 'in')
//    - holes         : 홀별 데이터 배열 (아래 참조)
//    - totalScore    : 총 타수
//    - totalPar      : 총 파
//    - scoreToPar    : 파 대비 점수
//    - stats         : 통계 객체 (버디/보기 등)
//    - createdAt     : 저장 시각 (Firestore 서버 타임스탬프)
//
//  holes 배열 각 원소:
//    - holeNumber    : 홀 번호 (1~18)
//    - par           : 파 (3|4|5)
//    - score         : 타수
//    - putts         : 퍼팅 수
//    - driverDirection : 드라이버 방향 ('left'|'center'|'right'|null)
//    - gir           : 그린 적중 여부 (true|false)
//    - memo          : 홀 메모 (문자열)
// ============================================================

const FIREBASE_CONFIG = {
  apiKey:            'AIzaSyBo4ELITxj21ynSBpZ_Ij5MLII5bdPbpDA',
  authDomain:        'my-diary-8f545.firebaseapp.com',
  projectId:         'my-diary-8f545',
  storageBucket:     'my-diary-8f545.appspot.com',
  messagingSenderId: '1026141611987',
  appId:             '1:1026141611987:web:30adcfd03a4ce5f676f126',
};
