// ============================================================
//  script.js - 골프 라운드 기록 앱 (Golf Round Tracker)
//
//  Firebase Auth + Firestore 연동
//  Firestore 'rounds' 컬렉션에 사용자별 라운드 저장
// ============================================================

// ============================================================
// 1. 전역 앱 상태 (Global App State)
// ============================================================

/** 앱 전체에서 공유되는 상태 객체 */
const APP = {
  user: null,          // Firebase 로그인 사용자 (null이면 비로그인)
  db: null,            // Firestore 인스턴스

  // 현재 입력 중인 라운드 데이터
  round: null,         // { courseName, date, courseType, holes[] }
  currentHoleIdx: 0,   // 현재 편집 중인 홀 인덱스 (0-based)

  // 히스토리 / 상세보기
  rounds: [],          // Firestore에서 불러온 전체 라운드 목록
  selectedRound: null, // 상세보기 중인 라운드 객체
  historyFilter: 'all', // 히스토리 필터 ('all' | 'year' | 'month')

  // Phase 2 추가
  statsFilter: 'month', // 통계 기간 필터 ('month' | '3months' | 'season')

  // Phase 3 추가
  functions: null,      // Firebase Functions 인스턴스
  chatMessages: [],     // 현재 채팅 히스토리 (메모리)
  goals: null           // 목표 데이터 { targetScore, monthlyRounds }
};

// ============================================================
// 2. Firebase 초기화 (Firebase Initialization)
// ============================================================

/** Firebase 초기화 및 인증 상태 감지 시작 */
function initFirebase() {
  try {
    // FIREBASE_CONFIG는 firebase-config.js에서 정의됨
    firebase.initializeApp(FIREBASE_CONFIG);
    APP.db = firebase.firestore();
    APP.functions = firebase.app().functions('asia-northeast3'); // Phase 3: 서울 리전

    // 오프라인 지원 활성화 (골프장에서 인터넷이 불안정해도 입력 가능)
    APP.db.enablePersistence({ synchronizeTabs: true }).catch(function(err) {
      if (err.code === 'failed-precondition') {
        // 여러 탭이 열려 있을 때 발생 - 무시해도 됨
        console.warn('[Firestore] 여러 탭이 열려 있어 오프라인 캐시가 비활성화되었습니다.');
      } else if (err.code === 'unimplemented') {
        // 브라우저가 지원하지 않는 경우
        console.warn('[Firestore] 이 브라우저는 오프라인 캐시를 지원하지 않습니다.');
      }
    });

    // 로그인 상태 변화 감지 (앱 전체 생명주기 동안 구독)
    firebase.auth().onAuthStateChanged(function(user) {
      hideLoading();
      if (user) {
        // ✅ 로그인된 상태
        handleSignIn(user);
      } else {
        // ❌ 비로그인 상태 → 로그인 화면으로
        APP.user = null;
        showScreen('screen-login');
        hideBottomNav();
      }
    });

  } catch (err) {
    console.error('[Firebase] 초기화 실패:', err);
    hideLoading();
    showToast('Firebase 초기화에 실패했습니다. 설정을 확인해 주세요.');
    showScreen('screen-login');
  }
}

// ============================================================
// 3. 인증 (Authentication)
// ============================================================

/** Google 로그인 팝업 실행 */
function signInWithGoogle() {
  const provider = new firebase.auth.GoogleAuthProvider();
  // 로그인 팝업 언어를 한국어로 설정
  firebase.auth().languageCode = 'ko';

  firebase.auth().signInWithPopup(provider).catch(function(err) {
    if (err.code !== 'auth/popup-closed-by-user') {
      console.error('[Auth] 로그인 오류:', err);
      showToast('로그인에 실패했습니다. 다시 시도해 주세요.');
    }
  });
}

/** 로그아웃 */
function signOut() {
  if (!confirm('로그아웃 하시겠습니까?')) return;
  firebase.auth().signOut().then(function() {
    APP.rounds = [];
    showToast('로그아웃 되었습니다.');
  });
}

/** 로그인 성공 후 처리 */
function handleSignIn(user) {
  APP.user = user;

  // 유저 UI 업데이트 (홈 화면 헤더)
  const avatar = document.getElementById('user-avatar');
  const nameEl = document.getElementById('user-name-small');
  if (avatar && user.photoURL) {
    avatar.src = user.photoURL;
    avatar.style.display = 'block';
  }
  if (nameEl) {
    // 이름에서 '님' 앞까지만 표시 (너무 길면 자름)
    const displayName = user.displayName || user.email || '';
    nameEl.textContent = displayName.length > 8
      ? displayName.slice(0, 8) + '…'
      : displayName;
  }

  showBottomNav();
  showScreen('screen-home');
  renderHome();
}

// ============================================================
// 4. 화면 전환 (Screen Navigation)
// ============================================================

/** 특정 화면을 활성화하고 나머지는 숨김 */
function showScreen(screenId) {
  // 모든 screen 요소를 hidden 처리
  document.querySelectorAll('.screen').forEach(function(el) {
    el.classList.add('hidden');
  });

  const target = document.getElementById(screenId);
  if (target) {
    target.classList.remove('hidden');
    // 스크롤 위치를 맨 위로 초기화
    target.scrollTop = 0;
  }

  // 하단 탭바 활성 탭 업데이트
  updateActiveNavTab(screenId);
}

/** 하단 탭바 활성 탭 표시 업데이트 */
function updateActiveNavTab(screenId) {
  const tabMap = {
    'screen-home':     'home',
    'screen-history':  'history',
    'screen-new-round':'round',
    'screen-stats':    'stats',
    'screen-ai-coach': 'coach'  // Phase 3 추가
  };
  const activeTab = tabMap[screenId];

  document.querySelectorAll('.nav-tab').forEach(function(btn) {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  });
}

/** 하단 탭바 표시 */
function showBottomNav() {
  document.getElementById('bottom-nav').classList.remove('hidden');
}

/** 하단 탭바 숨김 */
function hideBottomNav() {
  document.getElementById('bottom-nav').classList.add('hidden');
}

/** 로딩 오버레이 숨김 */
function hideLoading() {
  document.getElementById('loading-overlay').classList.add('hidden');
}

// ============================================================
// 5. 홈 화면 (Home Screen)
// ============================================================

/** 홈 화면 렌더링 (Phase 2 개선: 4개 통계, 핸디캡, 미니 그래프) */
function renderHome() {
  // 인사말 & 날짜 업데이트
  const greetingEl = document.getElementById('home-greeting');
  const dateEl = document.getElementById('home-date');

  if (greetingEl && APP.user) {
    const firstName = (APP.user.displayName || '골퍼').split(' ')[0];
    greetingEl.textContent = `안녕하세요, ${firstName}님! 👋`;
  }
  if (dateEl) {
    dateEl.textContent = formatDateKorean(new Date());
  }

  // Firestore에서 라운드 목록 불러오기
  loadRoundsFromFirestore(function(rounds) {
    APP.rounds = rounds;

    const now      = new Date();
    const yearStr  = String(now.getFullYear());
    const monthStr = yearStr + '-' + String(now.getMonth() + 1).padStart(2, '0');

    // 이번주 시작일 (7일 전)
    const weekAgo = new Date(now);
    weekAgo.setDate(now.getDate() - 7);
    const weekAgoStr = weekAgo.toISOString().split('T')[0];

    const seasonRounds = rounds.filter(function(r) { return r.date && r.date.startsWith(yearStr); });
    const monthRounds  = rounds.filter(function(r) { return r.date && r.date.startsWith(monthStr); });
    const weekRounds   = rounds.filter(function(r) { return r.date && r.date >= weekAgoStr; });

    // 4개 통계 카드
    document.getElementById('stat-rounds').textContent       = seasonRounds.length;
    document.getElementById('stat-month-rounds').textContent = monthRounds.length;
    document.getElementById('stat-week-rounds').textContent  = weekRounds.length;

    if (seasonRounds.length > 0) {
      const avgScore = seasonRounds.reduce(function(s, r) { return s + (r.totalScore || 0); }, 0) / seasonRounds.length;
      document.getElementById('stat-avg').textContent = avgScore.toFixed(1);
    } else {
      document.getElementById('stat-avg').textContent = '-';
    }

    // 핸디캡 / 베스트 / 최근 스코어 바 업데이트
    const hcp = calcHandicap(rounds);
    document.getElementById('home-handicap').textContent = hcp !== null ? hcp : '-';

    if (rounds.length > 0) {
      const scores = rounds.map(function(r) { return r.totalScore || 999; });
      document.getElementById('home-best').textContent         = Math.min.apply(null, scores) + '타';
      document.getElementById('home-recent-score').textContent = rounds[0].totalScore + '타';
    } else {
      document.getElementById('home-best').textContent         = '-';
      document.getElementById('home-recent-score').textContent = '-';
    }

    // 최근 5라운드 미니 스파크라인 차트
    renderHomeMiniChart(rounds);

    // 최근 라운드 5개 카드 렌더링
    renderRecentRounds(rounds.slice(0, 5));

    // Phase 3: 목표 카드 렌더링
    loadGoals();
  });
}

/** 최근 라운드 카드 목록 렌더링 */
function renderRecentRounds(rounds) {
  const container = document.getElementById('recent-rounds-list');
  if (!container) return;

  if (rounds.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="empty-state__icon">⛳</span>
        <p>아직 기록된 라운드가 없습니다.<br>첫 번째 라운드를 시작해보세요!</p>
      </div>`;
    return;
  }

  container.innerHTML = rounds.map(function(r) {
    return buildRoundCardHTML(r, true);
  }).join('');

  // 카드 클릭 이벤트 등록
  container.querySelectorAll('.round-card').forEach(function(card) {
    card.addEventListener('click', function() {
      const roundId = card.dataset.id;
      const round = APP.rounds.find(function(r) { return r.id === roundId; });
      if (round) showDetailScreen(round);
    });
  });
}

/** 라운드 카드 HTML 생성 (홈 & 히스토리 공용) */
function buildRoundCardHTML(r, showArrow) {
  const stats = r.stats || {};
  const diff = r.scoreToPar || 0;
  const diffClass = diff > 0 ? 'over' : diff < 0 ? 'under' : 'even';
  const diffText = diff > 0 ? `+${diff}` : diff === 0 ? 'E' : String(diff);

  const badges = [];
  if (stats.eagles  > 0) badges.push(`<span class="mini-badge eagle">🦅×${stats.eagles}</span>`);
  if (stats.birdies > 0) badges.push(`<span class="mini-badge birdie">🐦×${stats.birdies}</span>`);
  if (stats.pars    > 0) badges.push(`<span class="mini-badge par">⛳×${stats.pars}</span>`);
  if (stats.bogeys  > 0) badges.push(`<span class="mini-badge bogey">👎×${stats.bogeys}</span>`);
  if (stats.doubles > 0) badges.push(`<span class="mini-badge double">💀×${stats.doubles}</span>`);

  return `
    <div class="round-card" data-id="${r.id}">
      <div class="round-card__course">${escapeHtml(r.courseName)}</div>
      <div class="round-card__date">${formatDateDisplay(r.date)} · ${courseTypeLabel(r.courseType)}</div>
      <div class="round-card__scores">
        <div class="round-card__total">${r.totalScore}<span>타</span></div>
        <div class="round-card__par-diff ${diffClass}">${diffText}</div>
      </div>
      <div class="round-card__badges">${badges.join('')}</div>
    </div>`;
}

// ============================================================
// 6. 새 라운드 생성 화면 (New Round Screen)
// ============================================================

/** 새 라운드 화면으로 이동 */
function showNewRoundScreen() {
  // 오늘 날짜를 기본값으로 설정
  const dateInput = document.getElementById('input-date');
  if (dateInput && !dateInput.value) {
    dateInput.value = todayISO();
  }
  hideBottomNav(); // 폼 화면에서는 탭바 숨김

  // Phase 2: 자주 방문한 골프장 빠른 선택 목록 렌더링
  renderCourseQuickSelect();

  showScreen('screen-new-round');
}

/** "라운드 시작" 버튼 클릭 처리 */
function handleStartRound() {
  const courseName = document.getElementById('input-course-name').value.trim();
  const date = document.getElementById('input-date').value;

  // 입력 유효성 검사
  if (!courseName) {
    showToast('골프장 이름을 입력해 주세요.');
    document.getElementById('input-course-name').focus();
    return;
  }
  if (!date) {
    showToast('날짜를 선택해 주세요.');
    return;
  }

  // 코스 타입 읽기
  const courseTypeBtn = document.querySelector('#course-type-btns .btn-select.active');
  const courseType = courseTypeBtn ? courseTypeBtn.dataset.type : 'full';

  // 홀 수 결정 (아웃/인 = 9홀, 전체 = 18홀)
  const numHoles = courseType === 'full' ? 18 : 9;
  // 아웃은 1~9홀, 인은 10~18홀, 전체는 1~18홀
  const startHole = courseType === 'in' ? 10 : 1;

  // 라운드 상태 초기화
  APP.round = {
    courseName: courseName,
    date: date,
    courseType: courseType,
    holes: initHoles(numHoles, startHole)
  };
  APP.currentHoleIdx = 0;

  // 스코어 입력 화면으로 이동
  showScoreInputScreen();
}

/** 홀 데이터 배열 초기화 (모든 홀을 기본값으로 생성) */
function initHoles(numHoles, startHole) {
  return Array.from({ length: numHoles }, function(_, i) {
    return {
      holeNumber: startHole + i, // 실제 홀 번호 (1~18)
      par: 4,                    // 기본 파: 4
      score: 4,                  // 기본 스코어: 파와 같게
      putts: 2,                  // 기본 퍼팅: 2
      driverDirection: 'center', // 기본 드라이버 방향: 중앙
      gir: false,                // 기본 그린 적중: 미적중
      memo: ''                   // 기본 메모: 없음
    };
  });
}

// ============================================================
// 7. 홀별 스코어 입력 화면 (Score Input Screen)
// ============================================================

/** 스코어 입력 화면으로 이동 */
function showScoreInputScreen() {
  // 화면 상단 코스명 표시
  document.getElementById('score-input-course-name').textContent =
    APP.round.courseName;
  document.getElementById('hole-total-num').textContent =
    APP.round.holes.length;

  // 진행 도트 생성
  renderHoleDots();

  // 현재 홀 렌더링
  renderHole(APP.currentHoleIdx);

  hideBottomNav(); // 스코어 입력 중 탭바 숨김 (고정 footer와 겹침 방지)
  showScreen('screen-score-input');
}

/** 진행 도트 렌더링 (홀 수만큼 점 표시) */
function renderHoleDots() {
  const container = document.getElementById('hole-dots');
  if (!container) return;

  container.innerHTML = APP.round.holes.map(function(hole, i) {
    const isCurrent = i === APP.currentHoleIdx;
    const isScored = hole.score !== hole.par || hole.putts !== 2; // 기본값에서 변경된 경우
    let dotClass = 'hole-dot';
    if (isCurrent) dotClass += ' current';
    else if (isScored) dotClass += ' scored';

    return `<button class="hole-dot ${isCurrent ? 'current' : isScored ? 'scored' : ''}"
      data-hole-idx="${i}" title="${hole.holeNumber}번 홀"></button>`;
  }).join('');

  // 도트 클릭으로 홀 바로 이동
  container.querySelectorAll('.hole-dot').forEach(function(dot) {
    dot.addEventListener('click', function() {
      saveCurrentHoleState();
      APP.currentHoleIdx = parseInt(dot.dataset.holeIdx);
      renderHole(APP.currentHoleIdx);
      renderHoleDots();
    });
  });
}

/** 특정 홀 인덱스의 데이터를 UI에 렌더링 */
function renderHole(idx) {
  const hole = APP.round.holes[idx];
  const totalHoles = APP.round.holes.length;

  // 홀 번호 표시 업데이트
  document.getElementById('hole-current-num').textContent = hole.holeNumber;

  // ── 파 선택 버튼 업데이트 ──
  document.querySelectorAll('#par-btns .btn-select').forEach(function(btn) {
    btn.classList.toggle('active', parseInt(btn.dataset.par) === hole.par);
  });

  // ── 스코어 업데이트 ──
  document.getElementById('score-value').textContent = hole.score;
  updateScoreBadge(hole.par, hole.score);

  // ── 퍼팅 업데이트 ──
  document.getElementById('putts-value').textContent = hole.putts;

  // ── 드라이버 방향: 파3이면 숨김, 그 외에는 표시 ──
  const driverCard = document.getElementById('driver-card');
  if (hole.par === 3) {
    driverCard.classList.add('hidden');
  } else {
    driverCard.classList.remove('hidden');
    document.querySelectorAll('#driver-btns .btn-driver').forEach(function(btn) {
      btn.classList.toggle('active', btn.dataset.dir === hole.driverDirection);
    });
  }

  // ── GIR 업데이트 ──
  document.querySelectorAll('#gir-btns .btn-gir').forEach(function(btn) {
    const isGir = btn.dataset.gir === 'true';
    btn.classList.toggle('active', isGir === hole.gir);
  });

  // ── 메모 업데이트 ──
  document.getElementById('hole-memo').value = hole.memo || '';

  // ── 이전/다음 버튼 활성화/비활성화 ──
  document.getElementById('btn-prev-hole').disabled = idx === 0;
  document.getElementById('btn-next-hole').textContent =
    idx === totalHoles - 1 ? '완료 ✓' : '다음 홀 ▶';

  // ── 현재까지 합계 업데이트 ──
  updateRunningTotal();

  // ── 진행 도트 갱신 ──
  renderHoleDots();
}

/** 스코어 뱃지 업데이트 (파/스코어 값에 따라 자동 변경) */
function updateScoreBadge(par, score) {
  const result = getScoreResult(par, score);
  const badge = document.getElementById('score-badge');
  if (!badge) return;

  badge.textContent = result.label;
  // 기존 클래스를 모두 제거하고 새 클래스 추가
  badge.className = `score-badge ${result.cssClass}`;
}

/** 현재 홀 UI 상태를 APP.round.holes 배열에 저장 */
function saveCurrentHoleState() {
  const hole = APP.round.holes[APP.currentHoleIdx];
  if (!hole) return;

  hole.score = parseInt(document.getElementById('score-value').textContent) || hole.par;
  hole.putts = parseInt(document.getElementById('putts-value').textContent) || 0;
  hole.memo  = document.getElementById('hole-memo').value.trim();
  // par, driverDirection, gir는 버튼 클릭 시 즉시 저장됨
}

/** 현재까지의 총 타수와 파 대비 점수를 하단 바에 표시 */
function updateRunningTotal() {
  // 현재 화면에 표시된 값도 포함해서 계산
  saveCurrentHoleState();

  const totalScore = APP.round.holes.reduce(function(s, h) { return s + h.score; }, 0);
  const totalPar   = APP.round.holes.reduce(function(s, h) { return s + h.par;   }, 0);
  const diff = totalScore - totalPar;

  document.getElementById('running-score').textContent = totalScore;

  const diffEl = document.getElementById('running-diff');
  if (diff > 0) {
    diffEl.textContent = `+${diff}`;
    diffEl.className = 'running-total-bar__diff over';
  } else if (diff < 0) {
    diffEl.textContent = String(diff);
    diffEl.className = 'running-total-bar__diff under';
  } else {
    diffEl.textContent = 'E (이븐)';
    diffEl.className = 'running-total-bar__diff even';
  }
}

/** 이전 홀로 이동 */
function goPrevHole() {
  if (APP.currentHoleIdx <= 0) return;
  saveCurrentHoleState();
  APP.currentHoleIdx--;
  renderHole(APP.currentHoleIdx);
}

/** 다음 홀로 이동 (마지막 홀이면 라운드 완료 처리) */
function goNextHole() {
  saveCurrentHoleState();

  const totalHoles = APP.round.holes.length;

  if (APP.currentHoleIdx >= totalHoles - 1) {
    // 마지막 홀에서 '완료' 버튼 클릭 → 라운드 종료
    endRound();
  } else {
    APP.currentHoleIdx++;
    renderHole(APP.currentHoleIdx);
  }
}

/** 라운드 강제 종료 (상단 '종료' 버튼) */
function endRound() {
  saveCurrentHoleState();
  showSummaryScreen();
}

/** 라운드 취소 확인 */
function cancelRound() {
  if (confirm('라운드를 취소하시겠습니까?\n입력한 데이터는 저장되지 않습니다.')) {
    APP.round = null;
    APP.currentHoleIdx = 0;
    showScreen('screen-home');
    showBottomNav();
  }
}

// ============================================================
// 8. 라운드 요약 화면 (Summary Screen)
// ============================================================

/** 요약 화면 렌더링 및 표시 */
function showSummaryScreen() {
  hideBottomNav(); // 요약 화면도 탭바 숨김

  // 저장 버튼 초기화 (이전 라운드 저장 후 disabled 상태 리셋)
  const saveBtn = document.getElementById('btn-save-round');
  saveBtn.disabled = false;
  saveBtn.textContent = '💾 저장하기';

  const round = APP.round;
  const stats = calcRoundStats(round.holes);

  // 히어로 정보
  document.getElementById('summary-course-info').textContent =
    `${round.courseName} · ${formatDateDisplay(round.date)}`;
  document.getElementById('summary-total-score').textContent = stats.totalScore;

  // 파 대비 점수 표시
  const diffEl = document.getElementById('summary-par-diff');
  const diff = stats.scoreToPar;
  diffEl.textContent = diff > 0 ? `+${diff}` : diff === 0 ? 'E (이븐파)' : String(diff);
  diffEl.style.background =
    diff > 0 ? 'rgba(198,40,40,0.3)' : diff < 0 ? 'rgba(21,101,192,0.3)' : 'rgba(46,125,50,0.3)';

  // 스코어 분포 뱃지
  renderScoreDist('score-dist', stats);

  // 상세 통계 그리드 (퍼팅, 페어웨이, GIR)
  renderSummaryStatsGrid('summary-stats-grid', stats);

  // 스코어카드 표
  renderScorecardTable('scorecard-table', round.holes);

  // Phase 3: AI 분석 섹션 초기화 (이전 결과 숨김)
  var aiResult = document.getElementById('ai-round-result');
  var aiLoading = document.getElementById('ai-round-loading');
  if (aiResult)  aiResult.classList.add('hidden');
  if (aiLoading) aiLoading.classList.add('hidden');

  showScreen('screen-summary');
}

/** 스코어 분포 (이글/버디/파/보기/더블/트리플) 뱃지 렌더링 */
function renderScoreDist(containerId, stats) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const items = [
    { label: '이글🦅',   count: stats.eagles,  cls: 'eagle',  bg: '#fffbf0', color: '#b8860b' },
    { label: '버디🐦',   count: stats.birdies,  cls: 'birdie', bg: '#e3f2fd', color: '#1565c0' },
    { label: '파⛳',    count: stats.pars,     cls: 'par',    bg: '#e8f5e9', color: '#2e7d32' },
    { label: '보기👎',   count: stats.bogeys,   cls: 'bogey',  bg: '#fff3e0', color: '#e65100' },
    { label: '더블💀',  count: stats.doubles,  cls: 'double', bg: '#ffebee', color: '#c62828' },
    { label: '트리플💀💀', count: stats.triples, cls: 'triple', bg: '#f3e5f5', color: '#6a1b9a' }
  ];

  container.innerHTML = items.map(function(item) {
    return `
      <div class="score-dist-item" style="background:${item.bg}">
        <span class="score-dist-item__count" style="color:${item.color}">${item.count}</span>
        <span class="score-dist-item__label" style="color:${item.color}">${item.label}</span>
      </div>`;
  }).join('');
}

/** 통계 그리드 렌더링 (퍼팅, 페어웨이, GIR 등) */
function renderSummaryStatsGrid(containerId, stats) {
  const container = document.getElementById(containerId);
  if (!container) return;

  const items = [
    { label: '총 퍼팅',  value: stats.totalPutts },
    { label: '평균 퍼팅', value: stats.avgPutts },
    { label: '페어웨이',  value: `${stats.fairwaysHit}/${stats.fairwaysTotal}` },
    { label: '페어웨이%', value: `${stats.fairwayRate}%` },
    { label: 'GIR 적중',  value: `${stats.girsHit}/${stats.girsTotal}` },
    { label: 'GIR%',     value: `${stats.girRate}%` }
  ];

  container.innerHTML = items.map(function(item) {
    return `
      <div class="summary-stat-item">
        <div class="summary-stat-item__value">${item.value}</div>
        <div class="summary-stat-item__label">${item.label}</div>
      </div>`;
  }).join('');
}

/** 스코어카드 표 렌더링 */
function renderScorecardTable(tableId, holes) {
  const table = document.getElementById(tableId);
  if (!table) return;

  table.innerHTML = `
    <thead>
      <tr>
        <th>홀</th>
        <th>파</th>
        <th>스코어</th>
        <th>±</th>
        <th>퍼팅</th>
        <th>GIR</th>
      </tr>
    </thead>
    <tbody>
      ${holes.map(function(hole) {
        const diff = hole.score - hole.par;
        const result = getScoreResult(hole.par, hole.score);
        const diffText = diff > 0 ? `+${diff}` : diff === 0 ? 'E' : String(diff);
        const girText = hole.gir ? '✓' : '−';

        return `
          <tr>
            <td><strong>${hole.holeNumber}</strong></td>
            <td>${hole.par}</td>
            <td class="cell-${result.cssClass}"><strong>${hole.score}</strong></td>
            <td class="cell-${result.cssClass}">${diffText}</td>
            <td>${hole.putts}</td>
            <td style="color:${hole.gir ? '#2e7d32' : '#bbb'}">${girText}</td>
          </tr>`;
      }).join('')}
      <tr style="background:#f5f5f5;font-weight:700">
        <td>합계</td>
        <td>${holes.reduce(function(s, h) { return s + h.par; }, 0)}</td>
        <td colspan="2">${holes.reduce(function(s, h) { return s + h.score; }, 0)}타</td>
        <td>${holes.reduce(function(s, h) { return s + h.putts; }, 0)}</td>
        <td></td>
      </tr>
    </tbody>`;
}

/** "저장하기" 버튼 클릭 처리 */
function saveRound() {
  const btn = document.getElementById('btn-save-round');

  // 버튼 초기화 헬퍼 (오류 발생 시 항상 재활성화)
  function resetBtn() {
    btn.disabled = false;
    btn.textContent = '💾 저장하기';
  }

  if (!APP.user || !APP.db) {
    showToast('로그인이 필요합니다.');
    return;
  }
  if (!APP.round || !APP.round.holes) {
    showToast('라운드 데이터가 없습니다. 다시 시작해 주세요.');
    return;
  }

  btn.disabled = true;
  btn.textContent = '저장 중...';

  // Firestore에 저장할 데이터 구성 — try/catch로 동기 오류도 버튼 복원
  let roundData;
  try {
    const stats = calcRoundStats(APP.round.holes);

    // holes 배열을 명시적으로 정제 (undefined/함수 등 비직렬화 값 제거)
    const cleanHoles = APP.round.holes.map(function(h) {
      return {
        holeNumber:      h.holeNumber      || 1,
        par:             h.par             || 4,
        score:           h.score           || 4,
        putts:           h.putts           || 0,
        driverDirection: h.driverDirection || null,
        gir:             h.gir             === true,
        memo:            h.memo            || ''
      };
    });

    roundData = {
      userId:     APP.user.uid,
      courseName: APP.round.courseName || '',
      date:       APP.round.date       || '',
      courseType: APP.round.courseType || 'full',
      holes:      cleanHoles,
      totalScore: stats.totalScore,
      totalPar:   stats.totalPar,
      scoreToPar: stats.scoreToPar,
      stats: {
        eagles:        stats.eagles,
        birdies:       stats.birdies,
        pars:          stats.pars,
        bogeys:        stats.bogeys,
        doubles:       stats.doubles,
        triples:       stats.triples,
        totalPutts:    stats.totalPutts,
        avgPutts:      parseFloat(stats.avgPutts) || 0, // string → number
        fairwaysHit:   stats.fairwaysHit,
        fairwaysTotal: stats.fairwaysTotal,
        fairwayRate:   stats.fairwayRate,
        girsHit:       stats.girsHit,
        girsTotal:     stats.girsTotal,
        girRate:       stats.girRate
      },
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };
  } catch (err) {
    console.error('[saveRound] 데이터 준비 중 오류:', err);
    showToast('데이터 오류가 발생했습니다: ' + err.message);
    resetBtn();
    return;
  }

  APP.db.collection('rounds').add(roundData)
    .then(function(docRef) {
      console.log('[Firestore] 저장 완료:', docRef.id);
      showToast('라운드가 저장되었습니다! 🎉');
      APP.round = null;
      APP.currentHoleIdx = 0;
      showBottomNav();
      showScreen('screen-home');
      renderHome();
      // 저장 완료 후 버튼 복원 (다음 라운드를 위해)
      resetBtn();
    })
    .catch(function(err) {
      console.error('[Firestore] 저장 실패:', err.code, err.message);
      showToast('저장 실패 (' + (err.code || err.message) + ')');
      resetBtn();
    });
}

// ============================================================
// 9. 히스토리 화면 (History Screen)
// ============================================================

/** 히스토리 화면 렌더링 */
function renderHistory() {
  loadRoundsFromFirestore(function(rounds) {
    APP.rounds = rounds;
    filterAndRenderHistory();
  });
}

/** 현재 필터에 맞게 히스토리 목록 필터링 후 렌더링 */
function filterAndRenderHistory() {
  const now = new Date();
  let filtered = APP.rounds;

  if (APP.historyFilter === 'year') {
    const thisYear = now.getFullYear();
    filtered = filtered.filter(function(r) {
      return r.date && r.date.startsWith(String(thisYear));
    });
  } else if (APP.historyFilter === 'month') {
    const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    filtered = filtered.filter(function(r) {
      return r.date && r.date.startsWith(yearMonth);
    });
  }

  const container = document.getElementById('history-list');
  if (!container) return;

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="empty-state__icon">📋</span>
        <p>해당 기간에 기록된 라운드가 없습니다.</p>
      </div>`;
    return;
  }

  container.innerHTML = filtered.map(function(r) {
    return buildRoundCardHTML(r, false);
  }).join('');

  // 카드 클릭 → 상세보기
  container.querySelectorAll('.round-card').forEach(function(card) {
    card.addEventListener('click', function() {
      const roundId = card.dataset.id;
      const round = APP.rounds.find(function(r) { return r.id === roundId; });
      if (round) showDetailScreen(round);
    });
  });
}

// ============================================================
// 10. 상세보기 화면 (Detail Screen)
// ============================================================

/** 특정 라운드 상세보기 화면 표시 */
function showDetailScreen(round) {
  showBottomNav(); // 상세보기에서는 탭바 유지
  APP.selectedRound = round;

  const stats = round.stats || calcRoundStats(round.holes || []);

  document.getElementById('detail-course').textContent = round.courseName;
  document.getElementById('detail-date').textContent =
    `${formatDateDisplay(round.date)} · ${courseTypeLabel(round.courseType)}`;
  document.getElementById('detail-score').textContent = `${round.totalScore}타`;

  const diff = round.scoreToPar || 0;
  const diffEl = document.getElementById('detail-par-diff');
  diffEl.textContent = diff > 0 ? `+${diff}` : diff === 0 ? 'E (이븐파)' : String(diff);
  diffEl.style.background =
    diff > 0 ? 'rgba(198,40,40,0.3)' : diff < 0 ? 'rgba(21,101,192,0.3)' : 'rgba(46,125,50,0.3)';

  renderScoreDist('detail-score-dist', stats);
  renderSummaryStatsGrid('detail-stats-grid', stats);

  if (round.holes && round.holes.length > 0) {
    // Phase 2: 개선된 스코어카드 (아웃/인 소계 + 드라이버 방향 포함)
    renderDetailScorecardTable('detail-scorecard-table', round.holes);
  }

  // Phase 3: 저장된 AI 분석 불러오기
  loadDetailAI(round.id);

  showScreen('screen-detail');
}

/** 라운드 삭제 */
function deleteRound() {
  if (!APP.selectedRound) return;

  const roundId = APP.selectedRound.id;
  const courseName = APP.selectedRound.courseName;

  if (!confirm(`"${courseName}" 라운드를 삭제하시겠습니까?\n이 작업은 되돌릴 수 없습니다.`)) return;

  APP.db.collection('rounds').doc(roundId).delete()
    .then(function() {
      showToast(`"${courseName}" 라운드가 삭제되었습니다.`);
      APP.selectedRound = null;
      // 히스토리 화면으로 돌아가면서 목록 새로고침
      showScreen('screen-history');
      renderHistory();
    })
    .catch(function(err) {
      console.error('[Firestore] 삭제 실패:', err);
      showToast('삭제에 실패했습니다. 다시 시도해 주세요.');
    });
}

// ============================================================
// 11. Firestore CRUD
// ============================================================

/** Firestore에서 현재 사용자의 라운드 목록 불러오기 */
function loadRoundsFromFirestore(callback) {
  if (!APP.user || !APP.db) {
    callback([]);
    return;
  }

  APP.db.collection('rounds')
    .where('userId', '==', APP.user.uid)  // 현재 사용자 데이터만 조회
    .get()
    .then(function(snapshot) {
      const rounds = [];
      snapshot.forEach(function(doc) {
        rounds.push(Object.assign({ id: doc.id }, doc.data()));
      });

      // 날짜 내림차순 정렬 (최신 라운드가 위로)
      rounds.sort(function(a, b) {
        return b.date < a.date ? -1 : b.date > a.date ? 1 : 0;
      });

      callback(rounds);
    })
    .catch(function(err) {
      console.error('[Firestore] 불러오기 실패:', err);
      showToast('데이터를 불러오는데 실패했습니다.');
      callback([]);
    });
}

// ============================================================
// 12. 라운드 통계 계산 (Stats Calculation)
// ============================================================

/**
 * 홀 배열로 라운드 전체 통계 계산
 * @param {Array} holes - 홀 데이터 배열
 * @returns {Object} - 각종 통계 수치
 */
function calcRoundStats(holes) {
  if (!holes || holes.length === 0) {
    return {
      totalScore: 0, totalPar: 0, scoreToPar: 0,
      totalPutts: 0, avgPutts: '0.0',
      eagles: 0, birdies: 0, pars: 0, bogeys: 0, doubles: 0, triples: 0,
      fairwaysHit: 0, fairwaysTotal: 0, fairwayRate: 0,
      girsHit: 0, girsTotal: 0, girRate: 0
    };
  }

  let totalScore = 0, totalPar = 0, totalPutts = 0;
  let eagles = 0, birdies = 0, pars = 0, bogeys = 0, doubles = 0, triples = 0;
  let fairwaysHit = 0, fairwaysTotal = 0, girsHit = 0;

  holes.forEach(function(hole) {
    totalScore += hole.score;
    totalPar   += hole.par;
    totalPutts += hole.putts;

    // 스코어 결과 분류
    const diff = hole.score - hole.par;
    if (diff <= -2)     eagles++;
    else if (diff === -1) birdies++;
    else if (diff === 0)  pars++;
    else if (diff === 1)  bogeys++;
    else if (diff === 2)  doubles++;
    else                  triples++;

    // 페어웨이 안착률 (파4/파5 홀만 계산)
    if (hole.par > 3) {
      fairwaysTotal++;
      if (hole.driverDirection === 'center') fairwaysHit++;
    }

    // GIR (그린 인 레귤레이션)
    if (hole.gir) girsHit++;
  });

  return {
    totalScore, totalPar,
    scoreToPar: totalScore - totalPar,
    totalPutts,
    avgPutts: (totalPutts / holes.length).toFixed(1),
    eagles, birdies, pars, bogeys, doubles, triples,
    fairwaysHit, fairwaysTotal,
    fairwayRate:  fairwaysTotal > 0 ? Math.round(fairwaysHit / fairwaysTotal * 100) : 0,
    girsHit,
    girsTotal: holes.length,
    girRate: Math.round(girsHit / holes.length * 100)
  };
}

/**
 * 파와 스코어를 받아 결과 레이블과 CSS 클래스 반환
 * @param {number} par - 파
 * @param {number} score - 스코어
 * @returns {{ label: string, cssClass: string }}
 */
function getScoreResult(par, score) {
  if (score === 1) return { label: '홀인원⭐', cssClass: 'eagle' };
  const diff = score - par;
  if (diff <= -2)     return { label: '이글🦅',   cssClass: 'eagle'  };
  if (diff === -1)    return { label: '버디🐦',   cssClass: 'birdie' };
  if (diff === 0)     return { label: '파⛳',    cssClass: 'par'    };
  if (diff === 1)     return { label: '보기👎',   cssClass: 'bogey'  };
  if (diff === 2)     return { label: '더블💀',  cssClass: 'double' };
  return { label: `+${diff}💀💀`, cssClass: 'triple' };
}

// ============================================================
// 13. 유틸리티 함수 (Utility Functions)
// ============================================================

/** 오늘 날짜를 YYYY-MM-DD 형식으로 반환 */
function todayISO() {
  return new Date().toISOString().split('T')[0];
}

/** Date 객체를 한국어 날짜 문자열로 변환 (예: 2024년 1월 15일 월요일) */
function formatDateKorean(date) {
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 (${days[date.getDay()]}요일)`;
}

/** YYYY-MM-DD 형식을 표시용으로 변환 (예: 2024.01.15) */
function formatDateDisplay(dateStr) {
  if (!dateStr) return '';
  return dateStr.replace(/-/g, '.');
}

/** 코스 타입 코드를 한국어 레이블로 변환 */
function courseTypeLabel(type) {
  return type === 'out' ? '아웃' : type === 'in' ? '인' : '전체 18홀';
}

/** HTML 특수문자 이스케이프 (XSS 방지) */
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 토스트 알림 표시 */
function showToast(message, duration) {
  const toast = document.getElementById('toast');
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add('show');

  setTimeout(function() {
    toast.classList.remove('show');
  }, duration || 2800);
}

// ============================================================
// 14. 이벤트 리스너 등록 (Event Listeners)
// ============================================================

document.addEventListener('DOMContentLoaded', function() {

  // ── 로그인 화면 ──
  document.getElementById('btn-google-login').addEventListener('click', signInWithGoogle);

  // ── 홈 화면 ──
  document.getElementById('btn-logout').addEventListener('click', signOut);
  document.getElementById('btn-new-round').addEventListener('click', showNewRoundScreen);

  // ── 새 라운드 화면 ──
  document.getElementById('btn-back-from-new').addEventListener('click', function() {
    showBottomNav();
    showScreen('screen-home');
  });

  // 코스 타입 버튼 (아웃/인/전체) - 하나만 선택
  document.getElementById('course-type-btns').addEventListener('click', function(e) {
    const btn = e.target.closest('.btn-select');
    if (!btn) return;
    document.querySelectorAll('#course-type-btns .btn-select').forEach(function(b) {
      b.classList.remove('active');
    });
    btn.classList.add('active');
  });

  // 기본 파 버튼 선택
  document.getElementById('default-par-btns').addEventListener('click', function(e) {
    const btn = e.target.closest('.btn-select');
    if (!btn) return;
    document.querySelectorAll('#default-par-btns .btn-select').forEach(function(b) {
      b.classList.remove('active');
    });
    btn.classList.add('active');

    // '직접 입력' 선택시 입력 필드 표시
    const customParInput = document.getElementById('input-custom-par');
    if (btn.dataset.par === '0') {
      customParInput.classList.remove('hidden');
    } else {
      customParInput.classList.add('hidden');
    }
  });

  document.getElementById('btn-start-round').addEventListener('click', handleStartRound);

  // ── 스코어 입력 화면 ──
  document.getElementById('btn-cancel-round').addEventListener('click', cancelRound);
  document.getElementById('btn-end-round').addEventListener('click', endRound);

  // 파 선택 버튼
  document.getElementById('par-btns').addEventListener('click', function(e) {
    const btn = e.target.closest('.btn-select');
    if (!btn) return;

    // 버튼 활성화 전환
    document.querySelectorAll('#par-btns .btn-select').forEach(function(b) {
      b.classList.remove('active');
    });
    btn.classList.add('active');

    const newPar = parseInt(btn.dataset.par);
    const hole = APP.round.holes[APP.currentHoleIdx];
    hole.par = newPar;

    // 파 변경시 스코어 뱃지 즉시 업데이트
    const currentScore = parseInt(document.getElementById('score-value').textContent);
    updateScoreBadge(newPar, currentScore);

    // 파3 홀이면 드라이버 방향 숨김
    if (newPar === 3) {
      document.getElementById('driver-card').classList.add('hidden');
      hole.driverDirection = null; // 파3은 드라이버 없음
    } else {
      document.getElementById('driver-card').classList.remove('hidden');
      if (!hole.driverDirection) hole.driverDirection = 'center';
    }

    updateRunningTotal();
  });

  // 스코어 증감 버튼
  document.getElementById('btn-score-minus').addEventListener('click', function() {
    const el = document.getElementById('score-value');
    const current = parseInt(el.textContent);
    if (current <= 1) return; // 최소 1타
    el.textContent = current - 1;

    const par = APP.round.holes[APP.currentHoleIdx].par;
    APP.round.holes[APP.currentHoleIdx].score = current - 1;
    updateScoreBadge(par, current - 1);
    updateRunningTotal();
  });

  document.getElementById('btn-score-plus').addEventListener('click', function() {
    const el = document.getElementById('score-value');
    const current = parseInt(el.textContent);
    if (current >= 12) return; // 최대 12타
    el.textContent = current + 1;

    const par = APP.round.holes[APP.currentHoleIdx].par;
    APP.round.holes[APP.currentHoleIdx].score = current + 1;
    updateScoreBadge(par, current + 1);
    updateRunningTotal();
  });

  // 퍼팅 증감 버튼
  document.getElementById('btn-putts-minus').addEventListener('click', function() {
    const el = document.getElementById('putts-value');
    const current = parseInt(el.textContent);
    if (current <= 0) return; // 최소 0
    el.textContent = current - 1;
    APP.round.holes[APP.currentHoleIdx].putts = current - 1;
  });

  document.getElementById('btn-putts-plus').addEventListener('click', function() {
    const el = document.getElementById('putts-value');
    const current = parseInt(el.textContent);
    if (current >= 9) return; // 최대 9
    el.textContent = current + 1;
    APP.round.holes[APP.currentHoleIdx].putts = current + 1;
  });

  // 드라이버 방향 버튼
  document.getElementById('driver-btns').addEventListener('click', function(e) {
    const btn = e.target.closest('.btn-driver');
    if (!btn) return;

    document.querySelectorAll('#driver-btns .btn-driver').forEach(function(b) {
      b.classList.remove('active');
    });
    btn.classList.add('active');

    APP.round.holes[APP.currentHoleIdx].driverDirection = btn.dataset.dir;
  });

  // GIR 버튼
  document.getElementById('gir-btns').addEventListener('click', function(e) {
    const btn = e.target.closest('.btn-gir');
    if (!btn) return;

    document.querySelectorAll('#gir-btns .btn-gir').forEach(function(b) {
      b.classList.remove('active');
    });
    btn.classList.add('active');

    APP.round.holes[APP.currentHoleIdx].gir = btn.dataset.gir === 'true';
  });

  // 홀 메모 실시간 저장
  document.getElementById('hole-memo').addEventListener('input', function() {
    if (APP.round) {
      APP.round.holes[APP.currentHoleIdx].memo = this.value;
    }
  });

  // 이전/다음 홀 버튼
  document.getElementById('btn-prev-hole').addEventListener('click', goPrevHole);
  document.getElementById('btn-next-hole').addEventListener('click', goNextHole);

  // ── 요약 화면 ──
  document.getElementById('btn-save-round').addEventListener('click', saveRound);
  document.getElementById('btn-summary-home').addEventListener('click', function() {
    if (confirm('저장하지 않고 홈으로 돌아가시겠습니까?\n(데이터가 저장되지 않습니다)')) {
      APP.round = null;
      showBottomNav();
      showScreen('screen-home');
      renderHome();
    }
  });

  // ── 상세보기 화면 ──
  document.getElementById('btn-back-from-detail').addEventListener('click', function() {
    // 히스토리에서 왔으면 히스토리로, 홈에서 왔으면 홈으로
    showScreen('screen-history');
    renderHistory();
  });

  document.getElementById('btn-back-to-history').addEventListener('click', function() {
    showScreen('screen-history');
    renderHistory();
  });

  document.getElementById('btn-delete-round').addEventListener('click', deleteRound);

  // ── 하단 탭바 ──
  document.getElementById('bottom-nav').addEventListener('click', function(e) {
    const tab = e.target.closest('.nav-tab');
    if (!tab) return;

    const tabName = tab.dataset.tab;

    if (tabName === 'home') {
      showScreen('screen-home');
      renderHome();
    } else if (tabName === 'round') {
      showNewRoundScreen();
    } else if (tabName === 'coach') {
      // Phase 3: AI 코치 탭
      showScreen('screen-ai-coach');
      initAICoachScreen();
    } else if (tabName === 'stats') {
      showScreen('screen-stats');
      renderStats();
    } else if (tabName === 'history') {
      showScreen('screen-history');
      renderHistory();
    }
  });

  // ── 히스토리 필터 버튼 ──
  document.querySelectorAll('.filter-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.filter-btn').forEach(function(b) {
        b.classList.remove('active');
      });
      btn.classList.add('active');
      APP.historyFilter = btn.dataset.filter;
      filterAndRenderHistory();
    });
  });

  // ── Phase 2: 통계 기간 필터 버튼 ──
  document.querySelectorAll('.period-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.period-btn').forEach(function(b) {
        b.classList.remove('active');
      });
      btn.classList.add('active');
      APP.statsFilter = btn.dataset.period;
      renderStats();
    });
  });

  // ── Phase 3: AI 라운드 분석 (요약 화면) ──
  document.getElementById('btn-ai-analyze').addEventListener('click', analyzeRoundWithAI);
  document.getElementById('btn-copy-analysis').addEventListener('click', copyAIResult);

  // ── Phase 3: AI 분석 (상세보기 화면) ──
  document.getElementById('btn-detail-ai-analyze').addEventListener('click', function() {
    if (APP.selectedRound) analyzeDetailRoundWithAI(APP.selectedRound);
  });

  // ── Phase 3: 연습 조언 & 월간 리포트 (통계 화면) ──
  document.getElementById('btn-practice-advice').addEventListener('click', getPracticeAdviceAI);
  document.getElementById('btn-monthly-report').addEventListener('click', getMonthlyReportAI);

  // ── Phase 3: 채팅 (AI 코치 화면) ──
  document.getElementById('btn-chat-send').addEventListener('click', sendChatMessage);
  document.getElementById('chat-input').addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  });
  document.getElementById('btn-new-chat').addEventListener('click', function() {
    if (confirm('대화를 초기화하시겠습니까?')) {
      APP.chatMessages = [];
      var msgArea = document.getElementById('chat-messages');
      // 첫 인삿말 버블만 남기고 초기화
      msgArea.innerHTML = '<div class="chat-bubble chat-bubble--ai">'
        + '<div class="chat-bubble__avatar">🤖</div>'
        + '<div class="chat-bubble__content">'
        + '<p>안녕하세요! 저는 당신의 개인 AI 골프 코치입니다.</p>'
        + '<p>최근 라운드 데이터를 분석해서 맞춤 조언을 드릴게요. 무엇이든 물어보세요! ⛳</p>'
        + '<p class="chat-bubble__examples">예: "드라이버가 자꾸 왼쪽으로 가요" · "퍼팅을 줄이려면?" · "이번 달 평가해줘"</p>'
        + '</div></div>';
      showToast('대화가 초기화되었습니다.');
    }
  });

  // ── Phase 3: 목표 설정 모달 ──
  document.getElementById('btn-edit-goal').addEventListener('click', openGoalModal);
  document.getElementById('btn-close-goal-modal').addEventListener('click', closeGoalModal);
  document.getElementById('btn-save-goal').addEventListener('click', saveGoals);
  document.getElementById('btn-analyze-goals').addEventListener('click', analyzeGoalsWithAI);
  // 목표 카드가 없으면 홈 화면 첫 방문 시 모달 안내 (버튼 클릭으로만 열도록)
  document.getElementById('goal-modal').addEventListener('click', function(e) {
    if (e.target === this) closeGoalModal();
  });

});

// ============================================================
// 15. 앱 초기화 (App Start)
// ============================================================

// DOM이 완전히 로드된 후 Firebase 초기화 시작
// (firebase-config.js가 먼저 로드되어 FIREBASE_CONFIG가 준비된 상태여야 함)
window.addEventListener('load', function() {
  initFirebase();
});

// ============================================================
// 16. Phase 2 - 차트 인스턴스 관리 (Chart.js)
// ============================================================

/** 활성 Chart.js 인스턴스 저장소 (재생성 전에 반드시 destroy 필요) */
var CHARTS = {};

/**
 * 차트를 안전하게 파괴하고 새로 생성
 * @param {string} key     - CHARTS 딕셔너리 키
 * @param {string} canvasId - canvas 요소 id
 * @param {Object} config  - Chart.js 설정 객체
 */
function createChart(key, canvasId, config) {
  // 기존 인스턴스가 있으면 먼저 파괴 (메모리 누수 방지)
  if (CHARTS[key]) {
    CHARTS[key].destroy();
    CHARTS[key] = null;
  }
  var canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  CHARTS[key] = new Chart(canvas, config);
  return CHARTS[key];
}

// ============================================================
// 17. Phase 2 - 홈 화면 미니 그래프
// ============================================================

/** 홈 화면 최근 5라운드 스파크라인 차트 렌더링 */
function renderHomeMiniChart(rounds) {
  var wrap = document.getElementById('home-mini-chart-wrap');
  if (!wrap) return;

  // 날짜순 정렬 후 최근 5개 선택
  var recent = rounds
    .slice()
    .sort(function(a, b) { return a.date > b.date ? 1 : -1; })
    .slice(-5);

  // 라운드가 2개 미만이면 미니 차트 숨김
  if (recent.length < 2) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');

  var labels = recent.map(function(r) { return formatDateDisplay(r.date); });
  var scores = recent.map(function(r) { return r.totalScore || 0; });

  createChart('homeMini', 'chart-home-mini', {
    type: 'line',
    data: {
      labels: labels,
      datasets: [{
        data: scores,
        borderColor: '#d4af37',
        backgroundColor: 'rgba(212,175,55,0.15)',
        fill: true,
        tension: 0.4,
        pointBackgroundColor: '#d4af37',
        pointRadius: 4,
        borderWidth: 2,
        pointHoverRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) { return ctx.raw + '타'; }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: 'rgba(255,255,255,0.6)', font: { size: 10 } }
        },
        y: {
          grid: { color: 'rgba(255,255,255,0.1)' },
          ticks: { color: 'rgba(255,255,255,0.6)', font: { size: 10 } }
        }
      }
    }
  });
}

// ============================================================
// 18. Phase 2 - 핸디캡 계산 (간소화 버전)
// ============================================================

/**
 * 간소화 핸디캡 계산 (코스 레이팅/슬로프 없이 파 대비 스코어 기반)
 * - 최근 20라운드의 파 대비 점수 중 최저 N개의 평균 × 0.96
 * - 9홀 라운드는 18홀 기준으로 2배 보정
 * @param {Array} rounds - 전체 라운드 배열 (날짜 내림차순)
 * @returns {string|null} - 핸디캡 (소수점 1자리) 또는 null (데이터 부족)
 */
function calcHandicap(rounds) {
  var last20 = rounds.slice(0, 20);
  if (last20.length < 3) return null; // 최소 3라운드 필요

  // 각 라운드의 차등 점수 계산
  var diffs = last20.map(function(r) {
    var diff   = r.scoreToPar || 0;
    var is9hol = r.courseType === 'out' || r.courseType === 'in';
    return is9hol ? diff * 2 : diff; // 9홀은 18홀 기준으로 환산
  });

  // 라운드 수에 따라 최저 차등 선택 개수 결정 (USGA 방식 단순화)
  var n = diffs.length;
  var bestCount = n <= 6  ? 1
                : n <= 8  ? 2
                : n <= 10 ? 3
                : n <= 12 ? 4
                : n <= 14 ? 5
                : n <= 16 ? 6
                : n <= 18 ? 7
                : 8;

  // 오름차순 정렬 후 최저 N개 평균 × 0.96
  var sorted = diffs.slice().sort(function(a, b) { return a - b; });
  var best   = sorted.slice(0, bestCount);
  var avg    = best.reduce(function(s, v) { return s + v; }, 0) / best.length;

  return (avg * 0.96).toFixed(1);
}

// ============================================================
// 19. Phase 2 - 통계 화면 메인 로직
// ============================================================

/** 통계 화면 렌더링 진입점 */
function renderStats() {
  var loading = document.getElementById('stats-loading');
  var empty   = document.getElementById('stats-empty');
  var content = document.getElementById('stats-content');

  // 로딩 상태 표시
  loading.classList.remove('hidden');
  empty.classList.add('hidden');
  content.classList.add('hidden');

  loadRoundsFromFirestore(function(rounds) {
    APP.rounds = rounds;

    // 선택된 기간으로 필터링
    var filtered = filterRoundsByPeriod(rounds, APP.statsFilter);

    loading.classList.add('hidden');

    if (filtered.length === 0) {
      empty.classList.remove('hidden');
      return;
    }

    content.classList.remove('hidden');
    renderStatsContent(filtered, rounds);
  });
}

/**
 * 기간 필터에 따라 라운드 배열 필터링
 * @param {Array} rounds  - 전체 라운드
 * @param {string} period - 'month' | '3months' | 'season'
 */
function filterRoundsByPeriod(rounds, period) {
  var now      = new Date();
  var yearStr  = String(now.getFullYear());
  var monthStr = yearStr + '-' + String(now.getMonth() + 1).padStart(2, '0');

  if (period === 'month') {
    return rounds.filter(function(r) { return r.date && r.date.startsWith(monthStr); });
  } else if (period === '3months') {
    var ago = new Date(now);
    ago.setMonth(now.getMonth() - 3);
    var agoStr = ago.toISOString().split('T')[0];
    return rounds.filter(function(r) { return r.date && r.date >= agoStr; });
  } else {
    // 올시즌 = 올해
    return rounds.filter(function(r) { return r.date && r.date.startsWith(yearStr); });
  }
}

/** 통계 콘텐츠 전체 렌더링 */
function renderStatsContent(filtered, allRounds) {
  renderKpiCards(filtered);
  renderHandicapCard(allRounds);
  renderScoreTrendChart(filtered);
  renderScoreDistChart(filtered);
  renderHoleAvgChart(filtered);
  renderPuttTrendChart(filtered);
  renderPuttDistChart(filtered);
  renderDriverDistChart(filtered);
  renderFairwayTrendChart(filtered);
  renderCourseStats(filtered);
}

/** KPI 4개 카드 수치 업데이트 */
function renderKpiCards(rounds) {
  // 평균 스코어
  var avgScore = rounds.reduce(function(s, r) { return s + (r.totalScore || 0); }, 0) / rounds.length;
  document.getElementById('kpi-avg-score').textContent = avgScore.toFixed(1);

  // 홀당 평균 퍼팅
  var totalPutts = rounds.reduce(function(s, r) { return s + (r.stats && r.stats.totalPutts || 0); }, 0);
  var totalHoles = rounds.reduce(function(s, r) { return s + (r.holes ? r.holes.length : 0); }, 0);
  var avgPutts   = totalHoles > 0 ? totalPutts / totalHoles : 0;
  document.getElementById('kpi-avg-putts').textContent = avgPutts.toFixed(1);

  // 페어웨이 안착률
  var fwHit   = rounds.reduce(function(s, r) { return s + (r.stats && r.stats.fairwaysHit   || 0); }, 0);
  var fwTotal = rounds.reduce(function(s, r) { return s + (r.stats && r.stats.fairwaysTotal || 0); }, 0);
  var fwRate  = fwTotal > 0 ? Math.round(fwHit / fwTotal * 100) : 0;
  document.getElementById('kpi-fairway').textContent = fwRate + '%';

  // GIR 그린 적중률
  var girHit   = rounds.reduce(function(s, r) { return s + (r.stats && r.stats.girsHit   || 0); }, 0);
  var girTotal = rounds.reduce(function(s, r) { return s + (r.stats && r.stats.girsTotal || 0); }, 0);
  var girRate  = girTotal > 0 ? Math.round(girHit / girTotal * 100) : 0;
  document.getElementById('kpi-gir').textContent = girRate + '%';
}

/** 핸디캡 카드 렌더링 */
function renderHandicapCard(allRounds) {
  var hcp     = calcHandicap(allRounds);
  var valEl   = document.getElementById('handicap-value');
  var noteEl  = document.getElementById('handicap-note');

  if (hcp === null) {
    valEl.textContent  = '-';
    noteEl.textContent = '3라운드 이상 기록 필요';
  } else {
    // 양수면 '+' 접두 표시
    valEl.textContent  = parseFloat(hcp) > 0 ? '+' + hcp : String(hcp);
    noteEl.textContent = '최근 ' + Math.min(allRounds.length, 20) + '라운드 기준';
  }
}

// ============================================================
// 20. Phase 2 - 차트 렌더링 함수들
// ============================================================

/**
 * 선형 회귀 계산 (추세선 데이터 생성)
 * @param {number[]} values - Y 값 배열
 * @returns {number[]} - 회귀선 Y 값 배열
 */
function linearRegression(values) {
  var n = values.length;
  if (n < 2) return values.slice();

  var sumX  = 0, sumY  = 0, sumXY = 0, sumXX = 0;
  for (var i = 0; i < n; i++) {
    sumX  += i;
    sumY  += values[i];
    sumXY += i * values[i];
    sumXX += i * i;
  }
  var slope     = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
  var intercept = (sumY - slope * sumX) / n;

  return values.map(function(_, i) {
    return parseFloat((intercept + slope * i).toFixed(1));
  });
}

/** 스코어 변화 꺾은선 차트 (실선 + 추세 점선) */
function renderScoreTrendChart(rounds) {
  // 날짜 오름차순 정렬 (오래된 라운드를 왼쪽에)
  var sorted = rounds.slice().sort(function(a, b) { return a.date > b.date ? 1 : -1; });
  var labels = sorted.map(function(r) { return formatDateDisplay(r.date); });
  var scores = sorted.map(function(r) { return r.totalScore || 0; });
  var trend  = linearRegression(scores);

  // 최고/최저 텍스트 업데이트
  var best  = Math.min.apply(null, scores);
  var worst = Math.max.apply(null, scores);
  document.getElementById('stat-best').innerHTML  = '최고 <strong>' + best + '타</strong>';
  document.getElementById('stat-worst').innerHTML = '최저 <strong>' + worst + '타</strong>';

  createChart('scoreTrend', 'chart-score-trend', {
    type: 'line',
    data: {
      labels: labels,
      datasets: [
        {
          label: '스코어',
          data: scores,
          borderColor: '#1a5c38',
          backgroundColor: 'rgba(26,92,56,0.1)',
          fill: true,
          tension: 0.3,
          pointBackgroundColor: '#1a5c38',
          pointRadius: 5,
          pointHoverRadius: 7
        },
        {
          label: '추세',
          data: trend,
          borderColor: '#d4af37',
          borderDash: [6, 4],
          borderWidth: 2,
          pointRadius: 0,
          fill: false,
          tension: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              return ctx.dataset.label + ': ' + ctx.raw + '타';
            }
          }
        }
      },
      scales: {
        x: { ticks: { font: { size: 10 }, maxRotation: 45 } },
        y: { ticks: { font: { size: 11 } } }
      }
    }
  });
}

/** 스코어 분포 도넛 차트 + 범례 렌더링 */
function renderScoreDistChart(rounds) {
  // 전체 이글/버디/파/보기/더블/트리플 합산
  var totals = { eagles: 0, birdies: 0, pars: 0, bogeys: 0, doubles: 0, triples: 0 };
  rounds.forEach(function(r) {
    var s = r.stats || {};
    totals.eagles  += s.eagles  || 0;
    totals.birdies += s.birdies || 0;
    totals.pars    += s.pars    || 0;
    totals.bogeys  += s.bogeys  || 0;
    totals.doubles += s.doubles || 0;
    totals.triples += s.triples || 0;
  });

  var labels = ['이글', '버디', '파', '보기', '더블', '트리플'];
  var data   = [totals.eagles, totals.birdies, totals.pars, totals.bogeys, totals.doubles, totals.triples];
  // Phase 1 뱃지 색상과 동일하게 맞춤
  var colors = ['#b8860b', '#1565c0', '#2e7d32', '#e65100', '#c62828', '#6a1b9a'];
  var total  = data.reduce(function(s, v) { return s + v; }, 0);

  createChart('scoreDist', 'chart-score-dist', {
    type: 'doughnut',
    data: {
      labels: labels,
      datasets: [{ data: data, backgroundColor: colors, borderWidth: 2, borderColor: '#fff' }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '60%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              var pct = total > 0 ? Math.round(ctx.raw / total * 100) : 0;
              return ' ' + ctx.label + ': ' + ctx.raw + '개 (' + pct + '%)';
            }
          }
        }
      }
    }
  });

  // 오른쪽 범례 직접 렌더링
  var legend = document.getElementById('dist-legend');
  if (legend) {
    legend.innerHTML = labels.map(function(l, i) {
      var pct = total > 0 ? Math.round(data[i] / total * 100) : 0;
      return '<div class="legend-item">'
        + '<span class="legend-dot" style="background:' + colors[i] + '"></span>'
        + '<span class="legend-label">' + l + '</span>'
        + '<span class="legend-value">' + data[i] + '개</span>'
        + '<span class="legend-pct">' + pct + '%</span>'
        + '</div>';
    }).join('');
  }
}

/** 홀별 파 대비 평균 스코어 바 차트 */
function renderHoleAvgChart(rounds) {
  // 홀번호별 스코어/파 누적
  var holeData = {};
  rounds.forEach(function(r) {
    (r.holes || []).forEach(function(h) {
      var n = h.holeNumber;
      if (!holeData[n]) holeData[n] = { totalScore: 0, totalPar: 0, count: 0 };
      holeData[n].totalScore += h.score;
      holeData[n].totalPar   += h.par;
      holeData[n].count++;
    });
  });

  var holeNums = Object.keys(holeData).map(Number).sort(function(a, b) { return a - b; });
  if (holeNums.length === 0) return;

  var labels   = holeNums.map(function(n) { return n + '번'; });
  // 파 대비 평균 차이 (양수 = 오버, 음수 = 언더)
  var avgDiffs = holeNums.map(function(n) {
    var d = holeData[n];
    return parseFloat((d.totalScore / d.count - d.totalPar / d.count).toFixed(2));
  });

  // TOP3 약점 홀 (가장 많이 손해): 빨간색
  // TOP3 강점 홀 (가장 많이 이득): 파란색
  var indexed = avgDiffs.map(function(v, i) { return { v: v, i: i }; });
  indexed.sort(function(a, b) { return b.v - a.v; });

  var weakSet   = new Set(indexed.slice(0, 3).map(function(x) { return x.i; }));
  var strongSet = new Set(indexed.slice(-3).map(function(x) { return x.i; }));

  var barColors = avgDiffs.map(function(_, i) {
    if (weakSet.has(i))   return '#c62828'; // 약점: 빨간색
    if (strongSet.has(i)) return '#1565c0'; // 강점: 파란색
    return '#2d7a52';                       // 보통: 초록색
  });

  createChart('holeAvg', 'chart-hole-avg', {
    type: 'bar',
    data: {
      labels: labels,
      datasets: [{
        label: '파 대비 평균',
        data: avgDiffs,
        backgroundColor: barColors,
        borderRadius: 4,
        borderSkipped: false
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              var v = ctx.raw;
              return ' ' + (v > 0 ? '+' : '') + v + ' (파 대비)';
            }
          }
        }
      },
      scales: {
        y: {
          ticks: {
            font: { size: 11 },
            callback: function(v) { return v > 0 ? '+' + v : v; }
          },
          grid: { color: 'rgba(0,0,0,0.06)' }
        },
        x: { ticks: { font: { size: 10 } } }
      }
    }
  });
}

/** 라운드별 홀당 평균 퍼팅 변화 꺾은선 차트 */
function renderPuttTrendChart(rounds) {
  var sorted = rounds.slice().sort(function(a, b) { return a.date > b.date ? 1 : -1; });
  var labels = sorted.map(function(r) { return formatDateDisplay(r.date); });
  var avgPutts = sorted.map(function(r) {
    var holes = r.holes || [];
    if (holes.length === 0) return 0;
    var total = holes.reduce(function(s, h) { return s + (h.putts || 0); }, 0);
    return parseFloat((total / holes.length).toFixed(2));
  });

  createChart('puttTrend', 'chart-putt-trend', {
    type: 'line',
    data: {
      labels: labels,
      datasets: [{
        label: '홀당 평균 퍼팅',
        data: avgPutts,
        borderColor: '#2d7a52',
        backgroundColor: 'rgba(45,122,82,0.1)',
        fill: true,
        tension: 0.3,
        pointRadius: 4,
        pointBackgroundColor: '#2d7a52'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) { return ' 평균 ' + ctx.raw + '퍼팅'; }
          }
        }
      },
      scales: {
        y: { ticks: { font: { size: 11 } } },
        x: { ticks: { font: { size: 10 }, maxRotation: 45 } }
      }
    }
  });
}

/** 퍼팅 분포 도넛 차트 (1퍼팅 / 2퍼팅 / 3+퍼팅) */
function renderPuttDistChart(rounds) {
  var one = 0, two = 0, three = 0;
  rounds.forEach(function(r) {
    (r.holes || []).forEach(function(h) {
      var p = h.putts || 0;
      if (p <= 1)     one++;
      else if (p === 2) two++;
      else              three++;
    });
  });
  var total = one + two + three;

  createChart('puttDist', 'chart-putt-dist', {
    type: 'doughnut',
    data: {
      labels: ['1퍼팅', '2퍼팅', '3+퍼팅'],
      datasets: [{
        data: [one, two, three],
        backgroundColor: ['#4a9e72', '#d4af37', '#c62828'],
        borderWidth: 2,
        borderColor: '#fff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '60%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              var pct = total > 0 ? Math.round(ctx.raw / total * 100) : 0;
              return ' ' + ctx.label + ': ' + ctx.raw + '개 (' + pct + '%)';
            }
          }
        }
      }
    }
  });

  // 퍼팅 범례 렌더링
  var legend = document.getElementById('putt-legend');
  if (legend) {
    var pData   = [one, two, three];
    var pLabels = ['1퍼팅', '2퍼팅', '3+퍼팅'];
    var pColors = ['#4a9e72', '#d4af37', '#c62828'];
    legend.innerHTML = pLabels.map(function(l, i) {
      var pct = total > 0 ? Math.round(pData[i] / total * 100) : 0;
      return '<div class="legend-item">'
        + '<span class="legend-dot" style="background:' + pColors[i] + '"></span>'
        + '<span class="legend-label">' + l + '</span>'
        + '<span class="legend-value">' + pData[i] + '개</span>'
        + '<span class="legend-pct">' + pct + '%</span>'
        + '</div>';
    }).join('');
  }
}

/** 드라이버 방향 분포 도넛 차트 (좌 / 중앙 / 우) */
function renderDriverDistChart(rounds) {
  var left = 0, center = 0, right = 0;
  rounds.forEach(function(r) {
    (r.holes || []).forEach(function(h) {
      if (h.driverDirection === 'left')   left++;
      else if (h.driverDirection === 'center') center++;
      else if (h.driverDirection === 'right')  right++;
    });
  });
  var total = left + center + right;

  createChart('driverDist', 'chart-driver-dist', {
    type: 'doughnut',
    data: {
      labels: ['좌측', '중앙(FW)', '우측'],
      datasets: [{
        data: [left, center, right],
        backgroundColor: ['#e65100', '#1a5c38', '#1565c0'],
        borderWidth: 2,
        borderColor: '#fff'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '60%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              var pct = total > 0 ? Math.round(ctx.raw / total * 100) : 0;
              return ' ' + ctx.label + ': ' + ctx.raw + '회 (' + pct + '%)';
            }
          }
        }
      }
    }
  });

  // 드라이버 범례 렌더링
  var legend = document.getElementById('driver-legend');
  if (legend) {
    var dData   = [left, center, right];
    var dLabels = ['좌측', '중앙(FW)', '우측'];
    var dColors = ['#e65100', '#1a5c38', '#1565c0'];
    legend.innerHTML = dLabels.map(function(l, i) {
      var pct = total > 0 ? Math.round(dData[i] / total * 100) : 0;
      return '<div class="legend-item">'
        + '<span class="legend-dot" style="background:' + dColors[i] + '"></span>'
        + '<span class="legend-label">' + l + '</span>'
        + '<span class="legend-value">' + dData[i] + '회</span>'
        + '<span class="legend-pct">' + pct + '%</span>'
        + '</div>';
    }).join('');
  }
}

/** 페어웨이 안착률 변화 꺾은선 차트 */
function renderFairwayTrendChart(rounds) {
  var sorted = rounds.slice().sort(function(a, b) { return a.date > b.date ? 1 : -1; });
  var labels = sorted.map(function(r) { return formatDateDisplay(r.date); });
  var rates  = sorted.map(function(r) {
    var s = r.stats || {};
    return s.fairwaysTotal > 0 ? s.fairwayRate : 0;
  });

  createChart('fairwayTrend', 'chart-fairway-trend', {
    type: 'line',
    data: {
      labels: labels,
      datasets: [{
        label: '페어웨이 안착률(%)',
        data: rates,
        borderColor: '#4a9e72',
        backgroundColor: 'rgba(74,158,114,0.1)',
        fill: true,
        tension: 0.3,
        pointRadius: 4,
        pointBackgroundColor: '#4a9e72'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) { return ' ' + ctx.raw + '%'; }
          }
        }
      },
      scales: {
        y: {
          min: 0,
          max: 100,
          ticks: {
            font: { size: 11 },
            callback: function(v) { return v + '%'; }
          }
        },
        x: { ticks: { font: { size: 10 }, maxRotation: 45 } }
      }
    }
  });
}

/** 골프장별 평균 스코어 비교 목록 렌더링 */
function renderCourseStats(rounds) {
  var container = document.getElementById('course-stats-list');
  if (!container) return;

  // 골프장별 스코어 합산
  var courseMap = {};
  rounds.forEach(function(r) {
    if (!r.courseName) return;
    if (!courseMap[r.courseName]) courseMap[r.courseName] = { total: 0, count: 0 };
    courseMap[r.courseName].total += r.totalScore || 0;
    courseMap[r.courseName].count++;
  });

  // 평균 스코어 기준 오름차순 정렬 (낮은 스코어가 상위)
  var courses = Object.keys(courseMap).map(function(name) {
    var d = courseMap[name];
    return { name: name, avg: d.total / d.count, count: d.count };
  }).sort(function(a, b) { return a.avg - b.avg; });

  if (courses.length === 0) {
    container.innerHTML = '<p style="color:#888;font-size:0.85rem;padding:8px 0">데이터 없음</p>';
    return;
  }

  container.innerHTML = courses.map(function(c, i) {
    return '<div class="course-stat-item">'
      + '<div class="course-stat-rank">' + (i + 1) + '</div>'
      + '<div class="course-stat-item__name">' + escapeHtml(c.name) + '</div>'
      + '<div class="course-stat-item__rounds">' + c.count + '회</div>'
      + '<div class="course-stat-item__score">' + c.avg.toFixed(1) + '타</div>'
      + '</div>';
  }).join('');
}

// ============================================================
// 21. Phase 2 - 상세 스코어카드 (아웃/인 소계 포함)
// ============================================================

/**
 * 개선된 상세 스코어카드 렌더링
 * - 홀번호/파/타수/±/퍼팅/드라이버/GIR 7컬럼
 * - 18홀 라운드일 때 아웃(1~9) / 인(10~18) 소계 행 표시
 */
function renderDetailScorecardTable(tableId, holes) {
  var table = document.getElementById(tableId);
  if (!table) return;

  // 홀 번호 기준으로 아웃/인 분리
  var outHoles = holes.filter(function(h) { return h.holeNumber <= 9; });
  var inHoles  = holes.filter(function(h) { return h.holeNumber >= 10; });
  var isFullRound = outHoles.length > 0 && inHoles.length > 0;

  /** 홀 행 HTML 생성 */
  function buildHoleRows(holeSet) {
    return holeSet.map(function(hole) {
      var diff   = hole.score - hole.par;
      var result = getScoreResult(hole.par, hole.score);
      var diffTxt = diff > 0 ? '+' + diff : diff === 0 ? 'E' : String(diff);

      // 드라이버 방향 아이콘 + 색상
      var driverIcon  = hole.driverDirection === 'left'   ? '◀'
                      : hole.driverDirection === 'right'  ? '▶'
                      : hole.driverDirection === 'center' ? '●' : '-';
      var driverColor = (hole.driverDirection === 'left' || hole.driverDirection === 'right')
                      ? '#e65100' : '#2e7d32';

      return '<tr>'
        + '<td><strong>' + hole.holeNumber + '</strong></td>'
        + '<td>' + hole.par + '</td>'
        + '<td class="cell-' + result.cssClass + '"><strong>' + hole.score + '</strong></td>'
        + '<td class="cell-' + result.cssClass + '">' + diffTxt + '</td>'
        + '<td>' + hole.putts + '</td>'
        + '<td style="color:' + driverColor + ';font-weight:700">' + driverIcon + '</td>'
        + '<td style="color:' + (hole.gir ? '#2e7d32' : '#bbb') + '">' + (hole.gir ? '✓' : '−') + '</td>'
        + '</tr>';
    }).join('');
  }

  /** 소계 행 HTML 생성 */
  function buildSubtotalRow(label, holeSet) {
    if (holeSet.length === 0) return '';
    var tScore = holeSet.reduce(function(s, h) { return s + h.score; }, 0);
    var tPar   = holeSet.reduce(function(s, h) { return s + h.par;   }, 0);
    var tPutts = holeSet.reduce(function(s, h) { return s + h.putts; }, 0);
    var d      = tScore - tPar;
    var dTxt   = d > 0 ? '+' + d : d === 0 ? 'E' : String(d);
    return '<tr class="scorecard-subtotal">'
      + '<td colspan="2"><strong>' + label + ' 소계</strong></td>'
      + '<td><strong>' + tScore + '</strong></td>'
      + '<td>' + dTxt + '</td>'
      + '<td>' + tPutts + '</td>'
      + '<td></td><td></td>'
      + '</tr>';
  }

  // 전체 합계
  var totalScore = holes.reduce(function(s, h) { return s + h.score; }, 0);
  var totalPar   = holes.reduce(function(s, h) { return s + h.par;   }, 0);
  var totalPutts = holes.reduce(function(s, h) { return s + h.putts; }, 0);
  var totalDiff  = totalScore - totalPar;
  var totalDiffTxt = totalDiff > 0 ? '+' + totalDiff : totalDiff === 0 ? 'E' : String(totalDiff);

  table.innerHTML = '<thead><tr>'
    + '<th>홀</th><th>파</th><th>타수</th><th>±</th><th>퍼팅</th><th>드라이버</th><th>GIR</th>'
    + '</tr></thead>'
    + '<tbody>'
    + (outHoles.length > 0 ? buildHoleRows(outHoles) : '')
    + (isFullRound ? buildSubtotalRow('아웃', outHoles) : '')
    + (inHoles.length > 0 ? buildHoleRows(inHoles) : '')
    + (isFullRound ? buildSubtotalRow('인', inHoles) : '')
    + '<tr class="scorecard-total">'
    + '<td colspan="2"><strong>합계</strong></td>'
    + '<td><strong>' + totalScore + '타</strong></td>'
    + '<td>' + totalDiffTxt + '</td>'
    + '<td>' + totalPutts + '</td>'
    + '<td></td><td></td>'
    + '</tr>'
    + '</tbody>';
}

// ============================================================
// 22. Phase 2 - 골프장 빠른 선택 (즐겨찾기)
// ============================================================

/** 최근 방문한 골프장 목록을 새 라운드 화면에 표시 */
function renderCourseQuickSelect() {
  var section = document.getElementById('favorites-section');
  if (!section) return;

  // 라운드 기록에서 최근 골프장 5개 추출 (중복 제거)
  var seen    = {};
  var courses = [];
  APP.rounds.forEach(function(r) {
    if (r.courseName && !seen[r.courseName] && courses.length < 5) {
      seen[r.courseName] = true;
      courses.push(r.courseName);
    }
  });

  if (courses.length === 0) {
    section.classList.add('hidden');
    return;
  }

  section.classList.remove('hidden');

  var list = document.getElementById('course-quick-list');
  if (!list) return;

  list.innerHTML = courses.map(function(name) {
    return '<button class="course-quick-btn" data-name="' + escapeHtml(name) + '">'
      + escapeHtml(name)
      + '</button>';
  }).join('');

  // 클릭 시 골프장 이름 입력란에 자동 입력
  list.querySelectorAll('.course-quick-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var input = document.getElementById('input-course-name');
      if (input) input.value = btn.dataset.name;
      showToast('"' + btn.dataset.name + '" 선택됨');
    });
  });
}

// ============================================================
// 23. Phase 3 - Cloud Functions 공통 호출 유틸
// ============================================================

/**
 * Firebase Cloud Function 호출 래퍼
 * @param {string} name - 함수 이름
 * @param {Object} data - 전달할 데이터
 * @returns {Promise<any>}
 */
function callCloudFunction(name, data) {
  var fn = APP.functions.httpsCallable(name);
  return fn(data).then(function(result) {
    return result.data;
  });
}

// ============================================================
// 24. Phase 3 - AI 라운드 분석 (요약 화면)
// ============================================================

/** 요약 화면에서 현재 라운드 AI 분석 요청 */
function analyzeRoundWithAI() {
  if (!APP.round) return;
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }

  var btnEl     = document.getElementById('btn-ai-analyze');
  var loadingEl = document.getElementById('ai-round-loading');
  var resultEl  = document.getElementById('ai-round-result');

  btnEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');
  resultEl.classList.add('hidden');

  var stats = calcRoundStats(APP.round.holes);

  callCloudFunction('analyzeRound', {
    roundData: {
      courseName: APP.round.courseName,
      date:       APP.round.date,
      courseType: APP.round.courseType,
      totalScore: stats.totalScore,
      scoreToPar: stats.scoreToPar,
      stats:      stats,
      holes:      APP.round.holes
    }
  }).then(function(result) {
    loadingEl.classList.add('hidden');
    resultEl.classList.remove('hidden');
    renderAIAnalysisResult(result, 'ai-round-body');
  }).catch(function(err) {
    loadingEl.classList.add('hidden');
    btnEl.classList.remove('hidden');
    var msg = err.message || '분석에 실패했습니다.';
    if (msg.includes('일일 한도')) showToast('오늘 AI 분석 횟수를 모두 사용했습니다. (5회/일)');
    else showToast('AI 분석 오류: ' + msg);
    console.error('[AI analyzeRound]', err);
  });
}

/**
 * AI 분석 결과를 HTML로 렌더링 (타입라이터 효과 포함)
 * @param {Object} result - { summary, strengths[], improvements[], keyAdvice, oneLineSummary }
 * @param {string} containerId - 결과를 넣을 요소 id
 */
function renderAIAnalysisResult(result, containerId) {
  var el = document.getElementById(containerId);
  if (!el) return;

  var strengths    = (result.strengths    || []).map(function(s) { return '<li>' + escapeHtml(s) + '</li>'; }).join('');
  var improvements = (result.improvements || []).map(function(s) { return '<li>' + escapeHtml(s) + '</li>'; }).join('');

  var html = '';
  if (result.oneLineSummary) {
    html += '<div class="ai-one-liner">' + escapeHtml(result.oneLineSummary) + '</div>';
  }
  if (result.summary) {
    html += '<div class="ai-summary">' + escapeHtml(result.summary) + '</div>';
  }
  if (strengths) {
    html += '<div class="ai-section-label">✅ 잘한 점</div><ul class="ai-list">' + strengths + '</ul>';
  }
  if (improvements) {
    html += '<div class="ai-section-label">📌 개선 포인트</div><ul class="ai-list">' + improvements + '</ul>';
  }
  if (result.keyAdvice) {
    html += '<div class="ai-advice"><strong>💡 핵심 조언:</strong> ' + escapeHtml(result.keyAdvice) + '</div>';
  }

  el.innerHTML = html;

  // 타입라이터 효과: summary 텍스트에 적용
  var summaryEl = el.querySelector('.ai-summary');
  if (summaryEl && result.summary) {
    summaryEl.textContent = '';
    typewriterEffect(summaryEl, result.summary, 20);
  }
}

/** 타입라이터 효과 - text를 speed ms 간격으로 한 글자씩 출력 */
function typewriterEffect(element, text, speed) {
  var i = 0;
  element.classList.add('typing-cursor');
  var timer = setInterval(function() {
    if (i < text.length) {
      element.textContent += text[i];
      i++;
    } else {
      clearInterval(timer);
      element.classList.remove('typing-cursor');
    }
  }, speed || 25);
}

/** AI 분석 결과 클립보드 복사 */
function copyAIResult() {
  var bodyEl = document.getElementById('ai-round-body');
  if (!bodyEl) return;
  var text = bodyEl.innerText || bodyEl.textContent || '';
  if (!text.trim()) { showToast('복사할 내용이 없습니다.'); return; }
  navigator.clipboard.writeText(text).then(function() {
    showToast('분석 결과가 복사되었습니다!');
  }).catch(function() {
    showToast('복사에 실패했습니다.');
  });
}

// ============================================================
// 25. Phase 3 - 상세보기 화면 AI 분석
// ============================================================

/** 상세보기 화면에서 저장된 AI 분석 불러오기 */
function loadDetailAI(roundId) {
  var resultEl  = document.getElementById('detail-ai-result');
  var analyzeBtn = document.getElementById('btn-detail-ai-analyze');
  if (!resultEl || !analyzeBtn) return;

  resultEl.classList.add('hidden');
  analyzeBtn.classList.remove('hidden');

  if (!APP.user || !roundId) return;

  APP.db.collection('users').doc(APP.user.uid)
    .collection('aiAnalysis').doc('round_' + roundId)
    .get().then(function(doc) {
      if (doc.exists) {
        var data = doc.data();
        var result = data.result || data;
        resultEl.classList.remove('hidden');
        analyzeBtn.classList.add('hidden');
        renderAIAnalysisResult(result, 'detail-ai-body');
      }
    }).catch(function(err) {
      console.warn('[AI] 저장된 분석 불러오기 실패:', err);
    });
}

/** 상세보기 화면에서 AI 분석 실행 */
function analyzeDetailRoundWithAI(round) {
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }

  var btnEl     = document.getElementById('btn-detail-ai-analyze');
  var loadingEl = document.getElementById('detail-ai-loading');
  var resultEl  = document.getElementById('detail-ai-result');

  btnEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');
  resultEl.classList.add('hidden');

  var stats = round.stats || calcRoundStats(round.holes || []);

  callCloudFunction('analyzeRound', {
    roundId: round.id,
    roundData: {
      courseName: round.courseName,
      date:       round.date,
      courseType: round.courseType,
      totalScore: round.totalScore,
      scoreToPar: round.scoreToPar,
      stats:      stats,
      holes:      round.holes || []
    }
  }).then(function(result) {
    loadingEl.classList.add('hidden');
    resultEl.classList.remove('hidden');
    renderAIAnalysisResult(result, 'detail-ai-body');
  }).catch(function(err) {
    loadingEl.classList.add('hidden');
    btnEl.classList.remove('hidden');
    var msg = err.message || '분석에 실패했습니다.';
    showToast('AI 분석 오류: ' + msg);
    console.error('[AI analyzeRound detail]', err);
  });
}

// ============================================================
// 26. Phase 3 - AI 연습 조언 (통계 화면)
// ============================================================

/** 통계 화면에서 AI 연습 조언 요청 */
function getPracticeAdviceAI() {
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }

  var btnEl     = document.getElementById('btn-practice-advice');
  var loadingEl = document.getElementById('practice-loading');
  var resultEl  = document.getElementById('practice-result');

  btnEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');
  resultEl.classList.add('hidden');

  // 최근 3라운드 데이터 준비
  var recentRounds = APP.rounds.slice(0, 3);
  var recentStats = recentRounds.map(function(r) {
    return {
      date:        r.date,
      courseName:  r.courseName,
      totalScore:  r.totalScore,
      scoreToPar:  r.scoreToPar,
      stats:       r.stats || {}
    };
  });

  // 약점 홀 분석 (평균 vs 파 차이가 큰 홀)
  var holeAvgMap = {};
  recentRounds.forEach(function(r) {
    (r.holes || []).forEach(function(h) {
      if (!holeAvgMap[h.holeNumber]) holeAvgMap[h.holeNumber] = { total: 0, par: h.par, count: 0 };
      holeAvgMap[h.holeNumber].total += h.score;
      holeAvgMap[h.holeNumber].count++;
    });
  });
  var weakHoles = Object.keys(holeAvgMap).map(function(n) {
    var d = holeAvgMap[n];
    return { holeNumber: parseInt(n), avgScore: d.total / d.count, par: d.par, avgDiff: (d.total / d.count) - d.par };
  }).filter(function(h) { return h.avgDiff > 0.5; })
    .sort(function(a, b) { return b.avgDiff - a.avgDiff; })
    .slice(0, 3);

  callCloudFunction('getPracticeAdvice', {
    recentStats: recentStats,
    weakHoles:   weakHoles
  }).then(function(result) {
    loadingEl.classList.add('hidden');
    resultEl.classList.remove('hidden');
    renderPracticeResult(result, 'practice-result-body');
  }).catch(function(err) {
    loadingEl.classList.add('hidden');
    btnEl.classList.remove('hidden');
    var msg = err.message || '조언 생성에 실패했습니다.';
    if (msg.includes('일일 한도')) showToast('오늘 연습 조언을 이미 받으셨습니다. 내일 다시 시도해 주세요.');
    else showToast('오류: ' + msg);
    console.error('[AI getPracticeAdvice]', err);
  });
}

/**
 * 연습 조언 결과 렌더링
 * @param {Object} result - { focusItem, drills[], expectedImprovement, motivation }
 * @param {string} containerId
 */
function renderPracticeResult(result, containerId) {
  var el = document.getElementById(containerId);
  if (!el) return;

  var drills = (result.drills || []).map(function(d) { return '<li>' + escapeHtml(d) + '</li>'; }).join('');

  var html = '';
  if (result.focusItem) {
    html += '<div class="ai-section-label">🎯 오늘의 집중 포인트</div>'
          + '<div class="ai-advice">' + escapeHtml(result.focusItem) + '</div>';
  }
  if (drills) {
    html += '<div class="ai-section-label">🏌️ 추천 드릴</div><ul class="ai-list">' + drills + '</ul>';
  }
  if (result.expectedImprovement) {
    html += '<div class="ai-section-label">📈 기대 효과</div>'
          + '<div class="ai-summary">' + escapeHtml(result.expectedImprovement) + '</div>';
  }
  if (result.motivation) {
    html += '<div class="ai-one-liner">💪 ' + escapeHtml(result.motivation) + '</div>';
  }

  el.innerHTML = html;
}

// ============================================================
// 27. Phase 3 - 월간 AI 리포트 (통계 화면)
// ============================================================

/** 통계 화면에서 월간 AI 리포트 요청 */
function getMonthlyReportAI() {
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }

  var btnEl     = document.getElementById('btn-monthly-report');
  var loadingEl = document.getElementById('monthly-loading');
  var resultEl  = document.getElementById('monthly-result');

  btnEl.classList.add('hidden');
  loadingEl.classList.remove('hidden');
  resultEl.classList.add('hidden');

  // 이번달 기준 yearMonth 계산
  var now       = new Date();
  var yearMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');

  // 이번달 라운드만 필터링
  var monthRounds = APP.rounds.filter(function(r) {
    return r.date && r.date.startsWith(yearMonth);
  }).map(function(r) {
    return {
      date:       r.date,
      courseName: r.courseName,
      totalScore: r.totalScore,
      scoreToPar: r.scoreToPar,
      stats:      r.stats || {}
    };
  });

  if (monthRounds.length === 0) {
    loadingEl.classList.add('hidden');
    btnEl.classList.remove('hidden');
    showToast('이번달 라운드 데이터가 없습니다.');
    return;
  }

  callCloudFunction('getMonthlyReport', {
    yearMonth:    yearMonth,
    rounds:       monthRounds
  }).then(function(result) {
    loadingEl.classList.add('hidden');
    resultEl.classList.remove('hidden');
    renderMonthlyReportResult(result, 'monthly-result-body');
  }).catch(function(err) {
    loadingEl.classList.add('hidden');
    btnEl.classList.remove('hidden');
    var msg = err.message || '리포트 생성에 실패했습니다.';
    if (msg.includes('월간 한도')) showToast('이번달 리포트 생성 횟수(2회)를 모두 사용했습니다.');
    else showToast('오류: ' + msg);
    console.error('[AI getMonthlyReport]', err);
  });
}

/**
 * 월간 리포트 결과 렌더링
 * @param {Object} result - { monthlyReview, scoreAnalysis, bestHighlight, nextMonthGoal, focusPoints[] }
 * @param {string} containerId
 */
function renderMonthlyReportResult(result, containerId) {
  var el = document.getElementById(containerId);
  if (!el) return;

  var focusPoints = (result.focusPoints || []).map(function(p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('');

  var html = '';
  if (result.monthlyReview) {
    html += '<div class="ai-summary">' + escapeHtml(result.monthlyReview) + '</div>';
  }
  if (result.scoreAnalysis) {
    html += '<div class="ai-section-label">📊 스코어 분석</div>'
          + '<div class="ai-advice">' + escapeHtml(result.scoreAnalysis) + '</div>';
  }
  if (result.bestHighlight) {
    html += '<div class="ai-section-label">🏆 이달의 하이라이트</div>'
          + '<div class="ai-advice">' + escapeHtml(result.bestHighlight) + '</div>';
  }
  if (focusPoints) {
    html += '<div class="ai-section-label">🎯 다음달 집중 포인트</div><ul class="ai-list">' + focusPoints + '</ul>';
  }
  if (result.nextMonthGoal) {
    html += '<div class="ai-one-liner">🚀 다음달 목표: ' + escapeHtml(result.nextMonthGoal) + '</div>';
  }

  el.innerHTML = html;
}

// ============================================================
// 28. Phase 3 - AI 채팅 코치
// ============================================================

/** AI 코치 화면 초기화 (탭 전환 시 호출) */
function initAICoachScreen() {
  updateChatLimitDisplay();
  // 채팅 영역 맨 아래로 스크롤
  var msgArea = document.getElementById('chat-messages');
  if (msgArea) msgArea.scrollTop = msgArea.scrollHeight;
}

/** 일일 채팅 사용 횟수 표시 업데이트 */
function updateChatLimitDisplay() {
  if (!APP.user) return;
  var today = new Date().toISOString().split('T')[0];
  var limitKey = 'chatWithCoach_' + today;
  APP.db.collection('users').doc(APP.user.uid)
    .collection('limits').doc(limitKey)
    .get().then(function(doc) {
      var used  = doc.exists ? (doc.data().count || 0) : 0;
      var remain = Math.max(0, 10 - used);
      var textEl = document.getElementById('chat-limit-text');
      if (textEl) textEl.textContent = '오늘 남은 대화: ' + remain + '회';
    }).catch(function() {});
}

/** 채팅 메시지 전송 */
function sendChatMessage() {
  var inputEl = document.getElementById('chat-input');
  if (!inputEl) return;
  var msg = inputEl.value.trim();
  if (!msg) return;
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }

  inputEl.value = '';

  // 사용자 버블 추가
  appendChatBubble('user', msg);
  APP.chatMessages.push({ role: 'user', content: msg });

  // 타이핑 중 버블 표시
  var typingEl = appendChatBubble('ai-typing', '');

  // 플레이어 컨텍스트 준비
  var recentRounds = APP.rounds.slice(0, 5).map(function(r) {
    return { date: r.date, courseName: r.courseName, totalScore: r.totalScore, scoreToPar: r.scoreToPar };
  });
  var hcp = calcHandicap(APP.rounds);

  callCloudFunction('chatWithCoach', {
    userMessage:    msg,
    recentMessages: APP.chatMessages.slice(-10), // 최근 10개만
    playerContext: {
      handicap:     hcp,
      recentRounds: recentRounds,
      totalRounds:  APP.rounds.length
    }
  }).then(function(result) {
    // 타이핑 버블 제거 후 실제 응답 추가
    if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);

    var reply = (result && result.reply) ? result.reply : '죄송합니다, 응답을 생성하지 못했습니다.';
    APP.chatMessages.push({ role: 'assistant', content: reply });
    var bubble = appendChatBubble('ai', '');
    var contentEl = bubble ? bubble.querySelector('.chat-bubble__content p') : null;
    if (contentEl) typewriterEffect(contentEl, reply, 20);

    updateChatLimitDisplay();
  }).catch(function(err) {
    if (typingEl && typingEl.parentNode) typingEl.parentNode.removeChild(typingEl);
    var msg2 = err.message || '응답에 실패했습니다.';
    if (msg2.includes('일일 한도')) {
      appendChatBubble('ai', '오늘 대화 횟수(10회)를 모두 사용했습니다. 내일 다시 만나요! 🙏');
    } else {
      appendChatBubble('ai', '죄송합니다, 잠시 오류가 발생했습니다. 다시 시도해 주세요.');
    }
    console.error('[AI chat]', err);
    updateChatLimitDisplay();
  });
}

/**
 * 채팅 버블 DOM 추가
 * @param {'user'|'ai'|'ai-typing'} type
 * @param {string} text
 * @returns {HTMLElement} 추가된 버블 요소
 */
function appendChatBubble(type, text) {
  var msgArea = document.getElementById('chat-messages');
  if (!msgArea) return null;

  var div = document.createElement('div');

  if (type === 'user') {
    div.className = 'chat-bubble chat-bubble--user';
    div.innerHTML = '<div class="chat-bubble__content"><p>' + escapeHtml(text) + '</p></div>';
  } else if (type === 'ai-typing') {
    div.className = 'chat-bubble chat-bubble--ai';
    div.innerHTML = '<div class="chat-bubble__avatar">🤖</div>'
      + '<div class="chat-bubble__content">'
      + '<div class="typing-dots">'
      + '<span class="typing-dot"></span>'
      + '<span class="typing-dot"></span>'
      + '<span class="typing-dot"></span>'
      + '</div></div>';
  } else {
    div.className = 'chat-bubble chat-bubble--ai';
    div.innerHTML = '<div class="chat-bubble__avatar">🤖</div>'
      + '<div class="chat-bubble__content"><p>' + escapeHtml(text) + '</p></div>';
  }

  msgArea.appendChild(div);
  msgArea.scrollTop = msgArea.scrollHeight;
  return div;
}

// ============================================================
// 29. Phase 3 - 목표 관리 (홈 화면)
// ============================================================

/** Firestore에서 목표 데이터 불러와 홈 화면 카드 렌더링 */
function loadGoals() {
  if (!APP.user) return;

  APP.db.collection('users').doc(APP.user.uid)
    .collection('goals').doc('season')
    .get().then(function(doc) {
      if (doc.exists) {
        APP.goals = doc.data();
        renderGoalCard();
      } else {
        // 목표 미설정: 카드 숨김 (처음 방문자)
        var card = document.getElementById('goal-card');
        if (card) card.classList.add('hidden');
      }
    }).catch(function(err) {
      console.warn('[Goals] 불러오기 실패:', err);
    });
}

/** 홈 화면 목표 카드 렌더링 */
function renderGoalCard() {
  var card = document.getElementById('goal-card');
  var body = document.getElementById('goal-card-body');
  if (!card || !body || !APP.goals) return;

  card.classList.remove('hidden');

  var goals  = APP.goals;
  var rounds = APP.rounds;
  var now    = new Date();
  var yearStr = String(now.getFullYear());
  var monthStr = yearStr + '-' + String(now.getMonth() + 1).padStart(2, '0');

  var seasonRounds = rounds.filter(function(r) { return r.date && r.date.startsWith(yearStr); });
  var monthRounds  = rounds.filter(function(r) { return r.date && r.date.startsWith(monthStr); });

  // 베스트 스코어
  var bestScore = seasonRounds.length > 0
    ? Math.min.apply(null, seasonRounds.map(function(r) { return r.totalScore || 999; }))
    : null;

  var html = '';

  // 시즌 목표 스코어
  if (goals.targetScore) {
    var scoreProgress = bestScore !== null ? Math.min(100, Math.max(0,
      Math.round((1 - (bestScore - goals.targetScore) / Math.max(1, goals.targetScore * 0.2)) * 100)
    )) : 0;
    var scoreClass = scoreProgress >= 80 ? 'good' : scoreProgress >= 50 ? 'warning' : 'danger';
    html += '<div class="goal-item">'
      + '<div class="goal-item__label">🏌️ 목표 스코어: <strong>' + goals.targetScore + '타</strong></div>'
      + (bestScore ? '<div class="goal-item__label">현재 베스트: <strong>' + bestScore + '타</strong></div>' : '')
      + '<div class="goal-progress-bar"><div class="goal-progress-fill ' + scoreClass + '" style="width:' + scoreProgress + '%"></div></div>'
      + '</div>';
  }

  // 월별 라운드 목표
  if (goals.monthlyRounds) {
    var roundsPct = Math.min(100, Math.round((monthRounds.length / goals.monthlyRounds) * 100));
    var roundsClass = roundsPct >= 100 ? 'good' : roundsPct >= 50 ? 'warning' : 'danger';
    html += '<div class="goal-item" style="margin-top:8px">'
      + '<div class="goal-item__label">📅 이번달 라운드: <strong>' + monthRounds.length + '/' + goals.monthlyRounds + '회</strong></div>'
      + '<div class="goal-progress-bar"><div class="goal-progress-fill ' + roundsClass + '" style="width:' + roundsPct + '%"></div></div>'
      + '</div>';
  }

  body.innerHTML = html || '<p style="color:#aaa;font-size:0.85rem">목표를 설정해 보세요.</p>';
}

/** 목표 설정 모달 열기 */
function openGoalModal() {
  var modal = document.getElementById('goal-modal');
  if (!modal) return;

  // 현재 저장된 값 미리 채우기
  if (APP.goals) {
    var scoreInput  = document.getElementById('input-target-score');
    var roundsInput = document.getElementById('input-monthly-rounds');
    if (scoreInput  && APP.goals.targetScore)   scoreInput.value  = APP.goals.targetScore;
    if (roundsInput && APP.goals.monthlyRounds) roundsInput.value = APP.goals.monthlyRounds;
  }

  modal.classList.remove('hidden');
}

/** 목표 설정 모달 닫기 */
function closeGoalModal() {
  var modal = document.getElementById('goal-modal');
  if (modal) modal.classList.add('hidden');
}

/** 목표 저장 (Firestore) */
function saveGoals() {
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }

  var scoreInput  = document.getElementById('input-target-score');
  var roundsInput = document.getElementById('input-monthly-rounds');

  var targetScore   = scoreInput  ? parseInt(scoreInput.value)  : null;
  var monthlyRounds = roundsInput ? parseInt(roundsInput.value) : null;

  if (!targetScore && !monthlyRounds) {
    showToast('목표 스코어 또는 월별 라운드 수를 입력해 주세요.');
    return;
  }

  var data = {};
  if (targetScore   && targetScore > 0)   data.targetScore   = targetScore;
  if (monthlyRounds && monthlyRounds > 0) data.monthlyRounds = monthlyRounds;
  data.updatedAt = firebase.firestore.FieldValue.serverTimestamp();

  APP.db.collection('users').doc(APP.user.uid)
    .collection('goals').doc('season')
    .set(data, { merge: true })
    .then(function() {
      APP.goals = Object.assign(APP.goals || {}, data);
      closeGoalModal();
      renderGoalCard();
      showToast('목표가 저장되었습니다! 🎯');
    }).catch(function(err) {
      showToast('저장에 실패했습니다: ' + err.message);
      console.error('[Goals] 저장 실패:', err);
    });
}

/** 목표 달성 가능성 AI 분석 */
function analyzeGoalsWithAI() {
  if (!APP.user) { showToast('로그인이 필요합니다.'); return; }
  if (!APP.goals || (!APP.goals.targetScore && !APP.goals.monthlyRounds)) {
    showToast('먼저 목표를 설정해 주세요.');
    openGoalModal();
    return;
  }
  if (APP.rounds.length < 2) {
    showToast('AI 분석을 위해 최소 2개 이상의 라운드가 필요합니다.');
    return;
  }

  var btnEl = document.getElementById('btn-analyze-goals');
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '분석 중...';
  }

  var recentRounds = APP.rounds.slice(0, 10).map(function(r) {
    return { date: r.date, totalScore: r.totalScore, scoreToPar: r.scoreToPar };
  });

  callCloudFunction('analyzeGoals', {
    goals:        APP.goals,
    recentRounds: recentRounds
  }).then(function(result) {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = '🤖 목표 달성 분석'; }

    // 결과를 목표 카드 바디에 추가 표시
    var body = document.getElementById('goal-card-body');
    if (body && result) {
      var achievable = result.achievable ? '✅ 달성 가능' : '⚠️ 도전적';
      var prob = result.probability ? ' (' + result.probability + '%)' : '';
      var extra = '<div class="ai-advice" style="margin-top:12px">'
        + '<strong>🤖 AI 분석: ' + achievable + prob + '</strong><br>'
        + (result.analysis ? escapeHtml(result.analysis) + '<br>' : '')
        + (result.actionPlan ? '<em>' + escapeHtml(result.actionPlan) + '</em><br>' : '')
        + (result.encouragement ? '💪 ' + escapeHtml(result.encouragement) : '')
        + '</div>';

      // 기존 AI 분석 결과 교체 또는 추가
      var prevAI = body.querySelector('.ai-advice');
      if (prevAI) prevAI.outerHTML = extra;
      else body.insertAdjacentHTML('beforeend', extra);
    }
    showToast('목표 분석이 완료되었습니다!');
  }).catch(function(err) {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = '🤖 목표 달성 분석'; }
    var msg = err.message || '분석에 실패했습니다.';
    if (msg.includes('일일 한도')) showToast('오늘 목표 분석 횟수(3회)를 모두 사용했습니다.');
    else showToast('오류: ' + msg);
    console.error('[AI analyzeGoals]', err);
  });
}
