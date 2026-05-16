// ============================================================
//  sw.js - 서비스 워커 (Service Worker)
//  오프라인 지원 + 앱 셸 캐싱
//
//  앱을 업데이트했을 때: CACHE_NAME 버전 번호를 올려주세요
//  예) 'golf-score-v1' → 'golf-score-v2'
//  그러면 다음 접속 시 자동으로 새 캐시로 교체됩니다.
// ============================================================

const CACHE_NAME = 'golf-score-v3'; // Phase 3 업데이트 - AI 기능 추가

// 설치 시 캐시해둘 핵심 파일 목록 (앱 셸)
const CORE_FILES = [
  '/',
  '/index.html',
  '/style.css',
  '/script.js',
  '/firebase-config.js',
  '/manifest.json',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg'
];

// ── 설치 이벤트: 핵심 파일을 캐시에 저장 ──
self.addEventListener('install', function(event) {
  console.log('[SW] 설치:', CACHE_NAME);
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function(cache) {
        return cache.addAll(CORE_FILES);
      })
      .then(function() {
        // 이전 서비스 워커를 기다리지 않고 즉시 활성화
        return self.skipWaiting();
      })
      .catch(function(err) {
        console.error('[SW] 캐시 저장 실패:', err);
      })
  );
});

// ── 활성화 이벤트: 이전 버전 캐시 정리 ──
self.addEventListener('activate', function(event) {
  console.log('[SW] 활성화:', CACHE_NAME);
  event.waitUntil(
    caches.keys()
      .then(function(cacheNames) {
        return Promise.all(
          cacheNames
            .filter(function(name) { return name !== CACHE_NAME; })
            .map(function(name) {
              console.log('[SW] 이전 캐시 삭제:', name);
              return caches.delete(name);
            })
        );
      })
      .then(function() {
        // 열린 모든 탭/창에 즉시 적용
        return self.clients.claim();
      })
  );
});

// ── fetch 이벤트: 네트워크 요청 가로채기 ──
self.addEventListener('fetch', function(event) {
  const url = event.request.url;

  // Firebase/Google API 요청은 서비스 워커가 개입하지 않음
  // Firestore가 자체적으로 오프라인 캐시를 처리하기 때문
  if (
    url.includes('firestore.googleapis.com') ||
    url.includes('firebase.googleapis.com') ||
    url.includes('googleapis.com/identitytoolkit') ||
    url.includes('securetoken.googleapis.com') ||
    url.includes('firebaselogging') ||
    url.includes('firebaseinstallations')
  ) {
    return; // SW 개입 없이 브라우저가 직접 처리
  }

  // GET 요청만 캐시 처리 (POST 등은 그냥 통과)
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then(function(cached) {

      // 캐시 히트: 즉시 반환하고 백그라운드에서 최신 버전 업데이트 (Stale-While-Revalidate)
      if (cached) {
        fetch(event.request)
          .then(function(response) {
            if (response && response.ok && response.type !== 'opaque') {
              caches.open(CACHE_NAME).then(function(cache) {
                cache.put(event.request, response);
              });
            }
          })
          .catch(function() { /* 오프라인이면 무시 */ });

        return cached;
      }

      // 캐시 미스: 네트워크 요청 후 캐시에 저장
      return fetch(event.request)
        .then(function(response) {
          // 유효하지 않은 응답은 캐시하지 않음
          if (!response || !response.ok || response.type === 'opaque') {
            return response;
          }
          const cloned = response.clone();
          caches.open(CACHE_NAME).then(function(cache) {
            cache.put(event.request, cloned);
          });
          return response;
        })
        .catch(function() {
          // 완전히 오프라인인 경우: HTML 요청이면 캐시된 index.html 반환
          if (event.request.destination === 'document') {
            return caches.match('/index.html');
          }
        });
    })
  );
});
