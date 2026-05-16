// ============================================================
//  functions/index.js - Firebase Cloud Functions
//  Claude AI 연동 서버사이드 로직
//
//  환경변수 설정 방법:
//  1. 로컬 개발: functions/.env 파일에 CLAUDE_API_KEY=sk-ant-...
//  2. 프로덕션:  firebase functions:secrets:set CLAUDE_API_KEY
//
//  배포 방법:
//  cd functions && npm install
//  firebase deploy --only functions
//
//  ※ Firebase Blaze (종량제) 플랜 필요
// ============================================================

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions }   = require('firebase-functions/v2');
const admin                  = require('firebase-admin');
const Anthropic              = require('@anthropic-ai/sdk');

admin.initializeApp();

// 서울 리전으로 설정 (한국 사용자 레이턴시 최소화)
setGlobalOptions({ region: 'asia-northeast3', maxInstances: 10 });

// ============================================================
// 헬퍼 함수
// ============================================================

/** Claude 클라이언트 생성 (환경변수에서 API 키 로드) */
function getAnthropicClient() {
  const apiKey = process.env.CLAUDE_API_KEY;
  if (!apiKey) {
    throw new HttpsError('internal', 'Claude API 키가 설정되지 않았습니다. functions/.env 또는 Firebase Secrets 확인');
  }
  return new Anthropic({ apiKey });
}

/** 인증 확인 (로그인 필수) */
function requireAuth(auth) {
  if (!auth) {
    throw new HttpsError('unauthenticated', '로그인이 필요합니다.');
  }
}

/**
 * 일일 호출 횟수 체크 및 증가
 * Firestore users/{uid}/limits/{featureKey_date} 에 저장
 */
async function checkAndIncrementLimit(uid, featureKey, dailyLimit) {
  const db    = admin.firestore();
  const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  const ref   = db.doc(`users/${uid}/limits/${featureKey}_${today}`);

  const snap  = await ref.get();
  const count = snap.exists ? (snap.data().count || 0) : 0;

  if (count >= dailyLimit) {
    throw new HttpsError(
      'resource-exhausted',
      `오늘 사용 횟수(${dailyLimit}회)를 모두 사용했습니다. 내일 다시 시도해주세요.`
    );
  }

  // 카운트 증가
  await ref.set({ count: count + 1, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  return count + 1;
}

/** AI 응답에서 JSON 파싱 (실패 시 원문 반환) */
function safeParseJSON(text) {
  try {
    // 마크다운 코드블록 제거 후 JSON 추출
    const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const match   = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
  } catch (e) {
    console.warn('JSON 파싱 실패, 원문 반환:', e.message);
  }
  return null;
}

// ============================================================
// 1. 라운드 AI 분석 (하루 5회 제한)
// ============================================================

exports.analyzeRound = onCall(async (request) => {
  requireAuth(request.auth);
  const uid = request.auth.uid;

  await checkAndIncrementLimit(uid, 'analyzeRound', 5);

  const { roundData, roundId } = request.data;
  if (!roundData) throw new HttpsError('invalid-argument', '라운드 데이터가 필요합니다.');

  // 홀별 요약 텍스트 생성
  const holesSummary = (roundData.holes || []).map(h => {
    const diff = h.score - h.par;
    const diffStr = diff > 0 ? `+${diff}` : String(diff);
    const driver = h.driverDirection === 'left' ? '좌' : h.driverDirection === 'right' ? '우' : '중';
    return `${h.holeNumber}번(파${h.par}): ${h.score}타(${diffStr}) 퍼팅${h.putts} 드라이버${driver} GIR${h.gir ? 'O' : 'X'}`;
  }).join(', ');

  const stats = roundData.stats || {};

  const prompt = `당신은 경험 많은 골프 코치입니다. 아래 라운드 데이터를 분석해서 플레이어에게 친근하고 구체적인 피드백을 한국어로 주세요.

[라운드 정보]
골프장: ${roundData.courseName}
날짜: ${roundData.date}
총타수: ${roundData.totalScore}타 / 파${roundData.totalPar} (${roundData.scoreToPar > 0 ? '+' : ''}${roundData.scoreToPar})

[홀별 결과]
${holesSummary}

[통계 요약]
이글:${stats.eagles || 0} 버디:${stats.birdies || 0} 파:${stats.pars || 0} 보기:${stats.bogeys || 0} 더블이상:${(stats.doubles || 0) + (stats.triples || 0)}
총퍼팅:${stats.totalPutts || 0} (홀평균 ${stats.avgPutts || 0})
페어웨이:${stats.fairwaysHit || 0}/${stats.fairwaysTotal || 0}(${stats.fairwayRate || 0}%) GIR:${stats.girsHit || 0}/${stats.girsTotal || 0}(${stats.girRate || 0}%)

아래 JSON 형식으로만 응답하세요. 다른 텍스트는 절대 포함하지 마세요:
{
  "summary": "이번 라운드 총평 (2~3문장, 구체적 수치 포함)",
  "strengths": ["잘한 점 1 (구체적으로)", "잘한 점 2 (구체적으로)"],
  "improvements": ["개선 필요한 점 1 (구체적으로)", "개선 필요한 점 2 (구체적으로)"],
  "keyAdvice": "다음 라운드를 위한 가장 중요한 조언 1가지 (실천 가능하게)",
  "oneLineSummary": "오늘 라운드 한줄 평가 (재미있고 공감가게, 이모지 포함)"
}`;

  const anthropic = getAnthropicClient();
  const message   = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }]
  });

  const rawText = message.content[0].text;
  const parsed  = safeParseJSON(rawText);

  const result = parsed || {
    summary: rawText,
    strengths: [], improvements: [],
    keyAdvice: '', oneLineSummary: ''
  };

  // Firestore에 분석 결과 저장 (roundId 있을 때만)
  if (roundId) {
    const db = admin.firestore();
    await db.doc(`users/${uid}/aiAnalysis/round_${roundId}`).set({
      ...result,
      roundId,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
  }

  return { ...result, savedRoundId: roundId || null };
});

// ============================================================
// 2. 오늘의 AI 연습 조언 (하루 1회 제한)
// ============================================================

exports.getPracticeAdvice = onCall(async (request) => {
  requireAuth(request.auth);
  const uid   = request.auth.uid;
  const today = new Date().toISOString().split('T')[0];

  // 이미 오늘 생성된 조언 확인 (캐싱)
  const db       = admin.firestore();
  const existing = await db.doc(`users/${uid}/aiAnalysis/practice_${today}`).get();
  if (existing.exists) {
    return { ...existing.data(), cached: true };
  }

  await checkAndIncrementLimit(uid, 'practiceAdvice', 1);

  const { recentStats, weakHoles } = request.data;

  const weakHolesText = (weakHoles || []).slice(0, 3).map((h, i) =>
    `${i + 1}위: ${h.holeNum}번홀 (파${h.par} 대비 평균 +${h.avgDiff}타)`
  ).join('\n');

  const prompt = `당신은 경험 많은 골프 코치입니다. 아래 데이터를 바탕으로 오늘의 맞춤 연습 조언을 한국어로 주세요.

[최근 3라운드 평균]
평균 스코어: ${recentStats.avgScore}타
홀당 퍼팅: ${recentStats.avgPutts}개
페어웨이 안착률: ${recentStats.fairwayRate}%
GIR: ${recentStats.girRate}%

[약점 홀 TOP3]
${weakHolesText || '데이터 부족'}

아래 JSON 형식으로만 응답하세요:
{
  "focusItem": "오늘 가장 집중해야 할 연습 항목 (한 줄)",
  "drills": [
    "구체적인 연습 드릴 1 (방법 포함)",
    "구체적인 연습 드릴 2 (방법 포함)",
    "구체적인 연습 드릴 3 (방법 포함)"
  ],
  "expectedImprovement": "이 연습의 예상 개선 효과",
  "motivation": "오늘 하루 동기부여 한마디 (이모지 포함)"
}`;

  const anthropic = getAnthropicClient();
  const message   = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 800,
    messages: [{ role: 'user', content: prompt }]
  });

  const rawText = message.content[0].text;
  const parsed  = safeParseJSON(rawText);
  const result  = parsed || { focusItem: rawText, drills: [], expectedImprovement: '', motivation: '' };

  // Firestore 저장 (당일 캐싱)
  await db.doc(`users/${uid}/aiAnalysis/practice_${today}`).set({
    ...result,
    date: today,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { ...result, cached: false };
});

// ============================================================
// 3. 월간 AI 리포트 (월 2회 제한)
// ============================================================

exports.getMonthlyReport = onCall(async (request) => {
  requireAuth(request.auth);
  const uid = request.auth.uid;

  const { yearMonth, rounds } = request.data;
  if (!yearMonth || !rounds || rounds.length === 0) {
    throw new HttpsError('invalid-argument', '연월(YYYY-MM)과 라운드 데이터가 필요합니다.');
  }

  // 이미 생성된 리포트 확인 (캐싱)
  const db       = admin.firestore();
  const existing = await db.doc(`users/${uid}/aiAnalysis/monthly_${yearMonth}`).get();
  if (existing.exists) return { ...existing.data(), cached: true };

  await checkAndIncrementLimit(uid, `monthlyReport_${yearMonth}`, 2);

  const [year, month]  = yearMonth.split('-');
  const avgScore       = rounds.reduce((s, r) => s + r.totalScore, 0) / rounds.length;
  const bestRound      = rounds.reduce((b, r) => r.totalScore < b.totalScore ? r : b, rounds[0]);
  const worstRound     = rounds.reduce((w, r) => r.totalScore > w.totalScore ? r : w, rounds[0]);
  const courseCounts   = {};
  rounds.forEach(r => { courseCounts[r.courseName] = (courseCounts[r.courseName] || 0) + 1; });
  const topCourse      = Object.entries(courseCounts).sort((a, b) => b[1] - a[1])[0];

  const prompt = `당신은 경험 많은 골프 코치입니다. ${year}년 ${month}월 골프 월간 리포트를 작성해주세요.

[월간 데이터]
총 라운드: ${rounds.length}회
평균 스코어: ${avgScore.toFixed(1)}타
베스트 라운드: ${bestRound.totalScore}타 (${bestRound.courseName}, ${bestRound.date})
워스트 라운드: ${worstRound.totalScore}타 (${worstRound.courseName}, ${worstRound.date})
가장 많이 방문한 골프장: ${topCourse ? topCourse[0] + '(' + topCourse[1] + '회)' : '없음'}

아래 JSON 형식으로만 응답하세요:
{
  "monthlyReview": "이달의 골프 총평 (2~3문장)",
  "scoreAnalysis": "스코어 변화 및 특이사항 분석",
  "bestHighlight": "베스트 라운드 하이라이트",
  "nextMonthGoal": "다음달 목표 스코어 제안 (근거 포함)",
  "focusPoints": [
    "집중 개선 포인트 1",
    "집중 개선 포인트 2",
    "집중 개선 포인트 3"
  ]
}`;

  const anthropic = getAnthropicClient();
  const message   = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1200,
    messages: [{ role: 'user', content: prompt }]
  });

  const rawText = message.content[0].text;
  const parsed  = safeParseJSON(rawText);
  const result  = parsed || { monthlyReview: rawText, focusPoints: [] };

  await db.doc(`users/${uid}/aiAnalysis/monthly_${yearMonth}`).set({
    ...result,
    yearMonth,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { ...result, cached: false };
});

// ============================================================
// 4. AI 골프 코치 채팅 (하루 10회 제한)
// ============================================================

exports.chatWithCoach = onCall(async (request) => {
  requireAuth(request.auth);
  const uid = request.auth.uid;

  await checkAndIncrementLimit(uid, 'chat', 10);

  const { userMessage, recentMessages, playerContext } = request.data;
  if (!userMessage) throw new HttpsError('invalid-argument', '메시지가 필요합니다.');

  // 플레이어 컨텍스트 기반 시스템 프롬프트
  const systemPrompt = `당신은 친근하고 전문적인 개인 골프 코치입니다. 사용자의 실제 골프 데이터를 바탕으로 맞춤형 조언을 합니다.

[담당 플레이어 데이터]
- 예상 핸디캡: ${playerContext.handicap || '분석중'}
- 최근 평균 스코어: ${playerContext.avgScore || '데이터 없음'}타
- 평균 퍼팅(홀당): ${playerContext.avgPutts || '-'}개
- 페어웨이 안착률: ${playerContext.fairwayRate || '-'}%
- GIR: ${playerContext.girRate || '-'}%
- 주요 약점: ${playerContext.weakPoints || '분석 데이터 부족'}

규칙:
- 한국어로 친근하게 대화 (존댓말 사용)
- 실제 데이터 수치를 언급하며 구체적으로 조언
- 3~5문장으로 간결하게 답변
- 격려와 함께 실천 가능한 방법 제시`;

  // 최근 대화 기록 (최대 6개 메시지)
  const historyMessages = (recentMessages || []).slice(-6).map(m => ({
    role: m.role,
    content: m.content
  }));

  const anthropic = getAnthropicClient();
  const response  = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 600,
    system: systemPrompt,
    messages: [
      ...historyMessages,
      { role: 'user', content: userMessage }
    ]
  });

  const reply = response.content[0].text;

  // 대화 기록 Firestore 저장
  const db = admin.firestore();
  await db.collection(`users/${uid}/chatHistory`).add({
    userMessage,
    aiReply: reply,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { reply };
});

// ============================================================
// 5. 목표 달성 AI 분석 (하루 3회 제한)
// ============================================================

exports.analyzeGoals = onCall(async (request) => {
  requireAuth(request.auth);
  const uid = request.auth.uid;

  await checkAndIncrementLimit(uid, 'goalAnalysis', 3);

  const { goals, recentRounds } = request.data;

  const recentAvg = recentRounds.length > 0
    ? (recentRounds.reduce((s, r) => s + r.totalScore, 0) / recentRounds.length).toFixed(1)
    : null;

  // 최근 추세 계산
  let trend = '데이터 부족';
  if (recentRounds.length >= 3) {
    const sorted = recentRounds.slice().sort((a, b) => a.date > b.date ? 1 : -1);
    const first  = sorted.slice(0, Math.floor(sorted.length / 2));
    const last   = sorted.slice(Math.floor(sorted.length / 2));
    const firstAvg = first.reduce((s, r) => s + r.totalScore, 0) / first.length;
    const lastAvg  = last.reduce((s, r) => s + r.totalScore, 0) / last.length;
    trend = lastAvg < firstAvg ? `개선중 (${(firstAvg - lastAvg).toFixed(1)}타 향상)` : `다소 저조 (${(lastAvg - firstAvg).toFixed(1)}타 증가)`;
  }

  const prompt = `당신은 골프 코치입니다. 플레이어의 목표 달성 가능성을 분석해주세요.

[목표]
시즌 목표 스코어: ${goals.targetScore ? goals.targetScore + '타' : '미설정'}
월별 라운드 목표: ${goals.monthlyRounds ? goals.monthlyRounds + '회' : '미설정'}

[현재 상황]
최근 평균: ${recentAvg ? recentAvg + '타' : '데이터 없음'}
최근 추세: ${trend}
최근 라운드 수: ${recentRounds.length}회

아래 JSON 형식으로만 응답하세요:
{
  "achievable": true또는false,
  "probability": "달성 확률 예상 (예: 70%)",
  "analysis": "목표 달성 가능성 분석 (2문장)",
  "actionPlan": "달성을 위한 구체적 실천 방법",
  "encouragement": "격려 메시지 (이모지 포함)"
}`;

  const anthropic = getAnthropicClient();
  const message   = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 500,
    messages: [{ role: 'user', content: prompt }]
  });

  const rawText = message.content[0].text;
  const parsed  = safeParseJSON(rawText);

  return parsed || { achievable: null, analysis: rawText, encouragement: '' };
});
